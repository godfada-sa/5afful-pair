// The dashboard relay: passes clicks from a signed-in browser to that person's own bot, and the
// answers back. Everything is in memory, so nothing about a bot is ever stored here.
//
//   bot      -> POST /api/bot/link     one-time sign-in token (5 minutes)
//   bot      -> POST /api/bot/sync     "here are my results, what is next?" (held up to 20 s)
//   bot      -> POST /api/bot/unlink   sign every browser out
//   browser  -> POST /api/dash/open    token -> cookie
//   browser  -> GET  /api/dash/me      the bot's last status
//   browser  -> POST /api/dash/run     { type, args } -> the bot's answer
//   browser  -> POST /api/dash/logout
//
// A bot proves who it is with a random 256-bit key it made itself; only the key's hash is kept.
// Tokens and cookies are also kept only as hashes. After a restart of this site everybody is
// signed out and the owner asks the bot for a new link.
'use strict';

const crypto = require('crypto');

const LINK_MS = 5 * 60 * 1000;
const IDLE_MS = 60 * 60 * 1000;
const SESSION_MS = 12 * 60 * 60 * 1000;
const HOLD_MS = 20 * 1000;
const ANSWER_MS = 45 * 1000;
const ONLINE_MS = 30 * 1000;
const MAX_BOTS = 2000;
const MAX_WAITING = 10;
const COOKIE = 'safful_dash';
const TYPES = new Set([
  'status', 'settings.set', 'groups', 'group.get', 'group.set', 'restart',
  'plugins', 'plugin.prepare', 'plugin.confirm', 'plugin.toggle', 'plugin.remove',
]);

const hash = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const problem = (status, message) => Object.assign(new Error(message), { status, shown: true });

class Dashboard {
  constructor({ holdMs = HOLD_MS, answerMs = ANSWER_MS, now = Date.now } = {}) {
    Object.assign(this, { holdMs, answerMs, now });
    this.bots = new Map(); // id -> { id, status, seen, queue, waiting: Map(cmdId -> { resolve, timer }), hold, links: [times] }
    this.links = new Map(); // hash(token) -> { bot, until }
    this.sessions = new Map(); // hash(cookie) -> { bot, made, seen }
  }

  // ---------------------------------------------------------------- the bot's side
  botOf(req, create) {
    const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization || '');
    if (!m) throw problem(401, 'no bot key');
    const id = hash(m[1]);
    let bot = this.bots.get(id);
    if (!bot && create) {
      this.sweep();
      if (this.bots.size >= MAX_BOTS) throw problem(503, 'the dashboard is full');
      bot = { id, status: null, seen: 0, queue: [], waiting: new Map(), hold: null, links: [] };
      this.bots.set(id, bot);
    }
    return bot || null;
  }

  alive(s) {
    const t = this.now();
    return t - s.seen < IDLE_MS && t - s.made < SESSION_MS;
  }

  // is anybody signed in to this bot, or about to be?
  active(id) {
    const t = this.now();
    for (const l of this.links.values()) if (l.bot === id && l.until > t) return true;
    for (const s of this.sessions.values()) if (s.bot === id && this.alive(s)) return true;
    return false;
  }

  note(bot, status) {
    bot.seen = this.now();
    if (status && typeof status === 'object' && JSON.stringify(status).length < 4000) bot.status = status;
  }

  link(req, body) {
    const bot = this.botOf(req, true);
    const t = this.now();
    bot.links = bot.links.filter((x) => t - x < 60 * 1000);
    if (bot.links.length >= 6) throw problem(429, 'too many links');
    bot.links.push(t);
    this.note(bot, body.status);
    // only the newest link of a bot works
    for (const [k, l] of this.links) if (l.bot === bot.id) this.links.delete(k);
    const value = token();
    this.links.set(hash(value), { bot: bot.id, until: t + LINK_MS });
    return { token: value, minutes: LINK_MS / 60000 };
  }

  // conn: { gone, onClose(fn) } tells whether the bot's request is still there
  async sync(req, body, conn) {
    const bot = this.botOf(req, false);
    if (!bot) return { active: false, commands: [] };
    this.note(bot, body.status);
    for (const r of Array.isArray(body.results) ? body.results.slice(0, 20) : []) {
      const w = r && bot.waiting.get(r.id);
      if (!w) continue;
      bot.waiting.delete(r.id);
      clearTimeout(w.timer);
      w.resolve(r);
    }
    if (body.hold === false) return { active: this.active(bot.id), commands: [] };
    if (!bot.queue.length && this.active(bot.id)) {
      if (bot.hold) bot.hold(); // a newer request replaces an older one
      await new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          if (bot.hold === done) bot.hold = null;
          resolve();
        };
        const timer = setTimeout(done, this.holdMs);
        bot.hold = done;
        conn.onClose(done);
      });
    }
    // a request that ended meanwhile takes nothing with it: the clicks wait for the next one
    if (conn.gone) return null;
    bot.seen = this.now();
    return { active: this.active(bot.id), commands: bot.queue.splice(0) };
  }

  unlink(req) {
    const bot = this.botOf(req, false);
    if (bot) this.drop(bot);
    return { ok: true };
  }

  // forgets a bot and signs out everybody who was looking at it
  drop(bot) {
    for (const [k, l] of this.links) if (l.bot === bot.id) this.links.delete(k);
    for (const [k, s] of this.sessions) if (s.bot === bot.id) this.sessions.delete(k);
    for (const w of bot.waiting.values()) {
      clearTimeout(w.timer);
      w.resolve({ ok: false, error: 'The dashboard was closed.' });
    }
    bot.waiting.clear();
    this.bots.delete(bot.id);
    if (bot.hold) bot.hold();
  }

  // ---------------------------------------------------------------- the browser's side
  open(value) {
    const k = hash(value);
    const l = this.links.get(k);
    this.links.delete(k); // works once
    if (!l || l.until <= this.now() || !this.bots.has(l.bot)) throw problem(401, 'This link was already used or has expired. Send the dashboard command again.');
    const cookie = token();
    const t = this.now();
    this.sessions.set(hash(cookie), { bot: l.bot, made: t, seen: t });
    return cookie;
  }

  session(req) {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{20,100})(?:;|$)`).exec(req.headers.cookie || '');
    const k = m && hash(m[1]);
    const s = k && this.sessions.get(k);
    const bot = s && this.alive(s) && this.bots.get(s.bot);
    if (!bot) {
      if (k) this.sessions.delete(k);
      throw problem(401, 'You are signed out.');
    }
    return { k, s, bot };
  }

  me(req) {
    const { bot } = this.session(req);
    return { online: !!bot.hold || this.now() - bot.seen < ONLINE_MS, seen: bot.seen, status: bot.status };
  }

  async run(req, body) {
    const { s, bot } = this.session(req);
    if (!TYPES.has(body.type)) throw problem(400, 'Unknown action.');
    if (bot.waiting.size >= MAX_WAITING) throw problem(429, 'The bot is busy. Wait a moment.');
    s.seen = this.now();
    const id = crypto.randomUUID();
    const answer = new Promise((resolve) => {
      const timer = setTimeout(() => {
        bot.waiting.delete(id);
        bot.queue = bot.queue.filter((c) => c.id !== id); // a click the person has given up on never runs later
        resolve({ ok: false, offline: true, error: 'Your bot did not answer. Check that it is running.' });
      }, this.answerMs);
      bot.waiting.set(id, { resolve, timer });
    });
    bot.queue.push({ id, type: body.type, args: body.args && typeof body.args === 'object' ? body.args : {} });
    if (bot.hold) bot.hold();
    const r = await answer;
    if (r.ok) return { ok: true, data: r.data };
    return { ok: false, offline: !!r.offline, error: String(r.error || 'The bot could not do that.').slice(0, 300) };
  }

  logout(req) {
    try {
      this.sessions.delete(this.session(req).k);
    } catch (err) {
      // already signed out
    }
    return { ok: true };
  }

  sweep() {
    const t = this.now();
    for (const [k, l] of this.links) if (l.until <= t) this.links.delete(k);
    for (const [k, s] of this.sessions) if (!this.alive(s)) this.sessions.delete(k);
    for (const bot of [...this.bots.values()]) if (!this.active(bot.id) && t - bot.seen > 60 * 1000) this.drop(bot);
  }

  stop() {
    for (const bot of [...this.bots.values()]) this.drop(bot);
  }
}

module.exports = { Dashboard, COOKIE, SESSION_MS, TYPES };
