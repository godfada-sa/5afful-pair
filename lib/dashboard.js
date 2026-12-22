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
//   browser  -> GET  /api/dash/status  is "sign in with my number" switched on here?
//   browser  -> POST /api/dash/code    number -> the bot of that number sends a 6-digit code on WhatsApp
//   browser  -> POST /api/dash/verify  code -> cookie
//
// Signing in with a number: a bot that was linked here has a number key (lib/numberkey.js) and stays
// connected. Asking for a code answers the same for every number, so nobody can find out which
// numbers have a bot. A code only works in the browser that asked for it.
//
// A bot proves who it is with a random 256-bit key it made itself; only the key's hash is kept.
// Tokens and cookies are also kept only as hashes.
//
// STAYING SIGNED IN: with DASH_SECRET set, the cookie carries the bot's id and the time it was made,
// signed with a key made from DASH_SECRET. That browser stays signed in for REMEMBER_MS (renewed while
// it is used), also after a restart of this site, and nothing is stored for it. It ends with "Sign out"
// in that browser, or for every browser when the owner sends "dashboard off" (the bot gets a new key,
// so the old id never comes back). Without DASH_SECRET a restart signs everybody out, as before.
'use strict';

const crypto = require('crypto');
const { NumberKeys } = require('./numberkey');

const LINK_MS = 5 * 60 * 1000;
const IDLE_MS = 60 * 60 * 1000;
const SESSION_MS = 12 * 60 * 60 * 1000;
const REMEMBER_MS = 400 * 24 * 60 * 60 * 1000; // the longest a browser keeps a cookie
const RENEW_MS = 24 * 60 * 60 * 1000; // a remembered cookie in use is made new once a day
const HOLD_MS = 20 * 1000;
const IDLE_HOLD_MS = 50 * 1000; // a bot that only waits for a code request asks less often
const CODE_MS = 10 * 60 * 1000;
const CODE_TRIES = 5;
const DELIVER_MS = 7 * 60 * 1000; // a bot that connects a little later (this site just started) still gets the request
const HOUR = 60 * 60 * 1000;
const SENDS = [[60 * 1000, 1], [HOUR, 5], [24 * HOUR, 10]]; // codes for one number
const MAX_CODES = 5000;
const ANSWER_MS = 45 * 1000;
const ONLINE_MS = 30 * 1000;
const MAX_BOTS = 2000;
const MAX_WAITING = 10;
const COOKIE = 'safful_dash';
const TYPES = new Set([
  'status', 'settings.set', 'bot.get', 'bot.set', 'groups', 'group.get', 'group.set', 'restart',
  'plugins', 'plugin.prepare', 'plugin.confirm', 'plugin.toggle', 'plugin.remove',
]);

const hash = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const problem = (status, message) => Object.assign(new Error(message), { status, shown: true });

class Dashboard {
  constructor({ holdMs = HOLD_MS, idleHoldMs = IDLE_HOLD_MS, answerMs = ANSWER_MS, now = Date.now, keys = new NumberKeys() } = {}) {
    Object.assign(this, { holdMs, idleHoldMs, answerMs, now, keys });
    this.numbers = new Map(); // number -> { bot, issued }
    this.codes = new Map(); // hash(ticket) -> { number, code, until, tries, bot, asked }
    this.sends = new Map(); // number -> [times]
    this.bots = new Map(); // id -> { id, status, seen, queue, waiting: Map(cmdId -> { resolve, timer }), hold, links: [times] }
    this.links = new Map(); // hash(token) -> { bot, until }
    this.sessions = new Map(); // hash(cookie) -> { bot, made, seen, kept }
    this.ended = new Set(); // hash(cookie) of remembered cookies that signed out, and ids of bots that closed the dashboard, until a restart
    this.sign = this.keys.secret ? crypto.createHmac('sha256', this.keys.secret).update('5afful dashboard sign-in').digest() : null;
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
    if (s.kept) return t - s.made < REMEMBER_MS;
    return t - s.seen < IDLE_MS && t - s.made < SESSION_MS;
  }

  get keeps() { return !!this.sign; }

  // a remembered cookie: v1.<bot id>.<made>.<random>.<signature>
  seal(bot, made, salt = crypto.randomBytes(9).toString('base64url')) {
    const body = `v1.${bot}.${made.toString(36)}.${salt}`;
    return `${body}.${crypto.createHmac('sha256', this.sign).update(body).digest('base64url')}`;
  }
  unseal(value) {
    const m = /^v1\.([0-9a-f]{64})\.([0-9a-z]{1,12})\.([A-Za-z0-9_-]{12})\.([A-Za-z0-9_-]{43})$/.exec(value);
    if (!m || !this.sign) return null;
    const want = Buffer.from(this.seal(m[1], parseInt(m[2], 36), m[3]).split('.')[4]);
    const got = Buffer.from(m[4]);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    if (this.ended.has(m[1])) return null;
    return { bot: m[1], made: parseInt(m[2], 36), seen: this.now(), kept: true };
  }

  // is anybody signed in to this bot, or about to be?
  active(id) {
    const t = this.now();
    for (const l of this.links.values()) if (l.bot === id && l.until > t) return true;
    for (const s of this.sessions.values()) if (s.bot === id && this.alive(s)) return true;
    for (const c of this.codes.values()) if (c.bot === id && c.until > t) return true;
    return false;
  }

  // ties a bot to its number for as long as it shows a good key. The newest login of a number wins.
  bind(bot, key) {
    const k = key === undefined ? null : this.keys.check(key);
    const old = bot.number;
    if (old && (!k || k.number !== old)) {
      if ((this.numbers.get(old) || {}).bot === bot.id) this.numbers.delete(old);
      bot.number = null;
    }
    if (!k) return false;
    const cur = this.numbers.get(k.number);
    if (cur && cur.bot !== bot.id && cur.issued > k.issued) return false;
    this.numbers.set(k.number, { bot: bot.id, issued: k.issued });
    bot.number = k.number;
    for (const c of this.codes.values()) {
      if (!c.bot && c.number === k.number && this.now() - c.asked < DELIVER_MS) this.deliver(c, bot);
    }
    return true;
  }

  // the code itself is kept only until the bot has it; afterwards only its hash
  deliver(c, bot) {
    c.bot = bot.id;
    bot.queue.push({ id: crypto.randomUUID(), type: 'signin.code', args: { code: c.plain } });
    c.plain = null;
    if (bot.hold) bot.hold();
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
    if (this.stopped) throw problem(503, 'the site is restarting');
    const bot = this.botOf(req, !!this.keys.check(body.numberKey) || (body.visit === true && this.keeps));
    if (!bot) return { active: false, listen: false, keep: this.keeps, commands: [] };
    this.note(bot, body.status);
    const listen = this.bind(bot, body.numberKey);
    for (const r of Array.isArray(body.results) ? body.results.slice(0, 20) : []) {
      const w = r && bot.waiting.get(r.id);
      if (!w) continue;
      bot.waiting.delete(r.id);
      clearTimeout(w.timer);
      w.resolve(r);
    }
    if (body.hold === false) return { active: this.active(bot.id), listen, keep: this.keeps, commands: [] };
    const active = this.active(bot.id);
    if (!bot.queue.length && (active || listen || (body.visit === true && this.keeps))) {
      if (bot.hold) bot.hold(); // a newer request replaces an older one
      await new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          if (bot.hold === done) bot.hold = null;
          resolve();
        };
        const timer = setTimeout(done, active ? this.holdMs : this.idleHoldMs);
        bot.hold = done;
        conn.onClose(done);
      });
    }
    // a request that ended meanwhile takes nothing with it: the clicks wait for the next one
    if (conn.gone) return null;
    // "do not listen" would make the bot wait; a site that restarts wants it back at once
    if (this.stopped) throw problem(503, 'the site is restarting');
    bot.seen = this.now();
    return { active: this.active(bot.id), listen: listen && !!bot.number, keep: this.keeps, commands: bot.queue.splice(0) };
  }

  unlink(req) {
    const bot = this.botOf(req, false);
    if (bot) this.drop(bot);
    return { ok: true };
  }

  // forgets a bot and signs out everybody who was looking at it
  drop(bot) {
    this.ended.add(bot.id);
    for (const [k, l] of this.links) if (l.bot === bot.id) this.links.delete(k);
    for (const [k, s] of this.sessions) if (s.bot === bot.id) this.sessions.delete(k);
    for (const w of bot.waiting.values()) {
      clearTimeout(w.timer);
      w.resolve({ ok: false, error: 'The dashboard was closed.' });
    }
    bot.waiting.clear();
    for (const [k, c] of this.codes) if (c.bot === bot.id) this.codes.delete(k);
    if (bot.number && (this.numbers.get(bot.number) || {}).bot === bot.id) this.numbers.delete(bot.number);
    bot.number = null;
    this.bots.delete(bot.id);
    if (bot.hold) bot.hold();
  }

  // ---------------------------------------------------------------- the browser's side
  open(value) {
    const k = hash(value);
    const l = this.links.get(k);
    this.links.delete(k); // works once
    if (!l || l.until <= this.now() || !this.bots.has(l.bot)) throw problem(401, 'This link was already used or has expired. Send the dashboard command again.');
    return this.enter(l.bot);
  }

  enter(bot) {
    const t = this.now();
    const cookie = this.sign ? this.seal(bot, t) : token();
    this.sessions.set(hash(cookie), { bot, made: t, seen: t, kept: !!this.sign });
    return cookie;
  }

  // how long the cookie of a new sign-in lasts in the browser, in seconds
  get cookieAge() { return (this.sign ? REMEMBER_MS : SESSION_MS) / 1000; }

  // a remembered cookie that is in use gets a new one now and then, so it never runs out
  renew(req) {
    try {
      const { s } = this.session(req);
      if (!s.kept || this.now() - s.made < RENEW_MS) return null;
      return this.enter(s.bot);
    } catch (err) {
      return null;
    }
  }

  // asks the bot of a number to send a code. Every number gets the same answer.
  code(input) {
    if (!this.keys.on) throw problem(503, 'Signing in with a number is not switched on. Use a link instead.');
    const number = String(input || '').replace(/\D/g, '');
    if (!/^\d{8,15}$/.test(number)) throw problem(400, 'Type the full number with its country code, for example 233 24 123 4567.');
    const t = this.now();
    const sent = (this.sends.get(number) || []).filter((x) => t - x < 24 * HOUR);
    for (const [ms, max] of SENDS) {
      if (sent.filter((x) => t - x < ms).length >= max) {
        throw problem(429, ms > 60 * 1000 ? 'Too many codes for this number. Try again later, or use a link.' : 'A code was just asked for. Wait a minute before you ask again.');
      }
    }
    if (this.codes.size >= MAX_CODES) throw problem(503, 'The site is busy. Use a link instead.');
    sent.push(t);
    this.sends.set(number, sent);
    const ticket = token();
    const plain = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const c = { number, plain, code: hash(`${ticket}|${plain}`), until: t + CODE_MS, tries: 0, bot: null, asked: t };
    this.codes.set(hash(ticket), c);
    const known = this.numbers.get(number);
    const bot = known && this.bots.get(known.bot);
    if (bot) this.deliver(c, bot);
    return { ticket, minutes: CODE_MS / 60000 };
  }

  verify(ticket, input) {
    const k = hash(ticket);
    const c = this.codes.get(k);
    if (!c || c.until <= this.now()) throw problem(400, 'This code has expired. Ask for a new one.');
    c.tries += 1;
    const good = crypto.timingSafeEqual(Buffer.from(hash(`${ticket}|${String(input || '').trim()}`)), Buffer.from(c.code));
    if (good && c.bot && this.bots.has(c.bot)) {
      this.codes.delete(k); // works once
      return this.enter(c.bot);
    }
    if (c.tries >= CODE_TRIES) {
      this.codes.delete(k);
      throw problem(400, 'Too many wrong codes. Ask for a new one.');
    }
    throw problem(400, 'That code is not right. Check the newest message from your bot.');
  }

  session(req) {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_.-]{20,200})(?:;|$)`).exec(req.headers.cookie || '');
    const k = m && hash(m[1]);
    let s = k && this.sessions.get(k);
    if (!s && k && !this.ended.has(k)) { // a remembered cookie after a restart of this site
      s = this.unseal(m[1]);
      if (s) this.sessions.set(k, s);
    }
    const ok = s && this.alive(s) && (s.kept ? !this.ended.has(s.bot) : this.bots.has(s.bot));
    if (!ok) {
      if (k) this.sessions.delete(k);
      throw problem(401, 'You are signed out.');
    }
    // a remembered visit whose bot is not connected right now stays signed in; the bot comes back by itself
    return { k, s, bot: this.bots.get(s.bot) || null };
  }

  me(req) {
    const { bot } = this.session(req);
    if (!bot) return { online: false, seen: 0, status: null };
    return { online: !!bot.hold || this.now() - bot.seen < ONLINE_MS, seen: bot.seen, status: bot.status };
  }

  async run(req, body) {
    const { s, bot } = this.session(req);
    if (!TYPES.has(body.type)) throw problem(400, 'Unknown action.');
    if (!bot) return { ok: false, offline: true, error: 'Your bot is not connected right now. Check that it is running and up to date.' };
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
      const { k, s } = this.session(req);
      this.sessions.delete(k);
      if (s.kept) this.ended.add(k);
    } catch (err) {
      // already signed out
    }
    return { ok: true };
  }

  sweep() {
    const t = this.now();
    for (const [k, l] of this.links) if (l.until <= t) this.links.delete(k);
    for (const [k, s] of this.sessions) if (!this.alive(s) || (s.kept && this.now() - s.seen > IDLE_MS)) this.sessions.delete(k); // a remembered one comes back from its cookie
    for (const [k, c] of this.codes) if (c.until <= t) this.codes.delete(k);
    for (const [n, list] of this.sends) if (t - list[list.length - 1] > 24 * HOUR) this.sends.delete(n);
    for (const bot of [...this.bots.values()]) if (!bot.hold && !this.active(bot.id) && t - bot.seen > 60 * 1000) this.drop(bot);
  }

  stop() {
    this.stopped = true;
    for (const bot of [...this.bots.values()]) this.drop(bot);
  }
}

module.exports = { Dashboard, COOKIE, SESSION_MS, REMEMBER_MS, TYPES };
