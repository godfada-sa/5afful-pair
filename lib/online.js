'use strict';
// Which bots are online, for the admin page (/admin).
//   A bot (1.5.0 and later) sends { id, version, name?, username? } every 10 minutes. id is a random number the bot made for this; only a hash is kept.
//   The list is only in memory: a restart starts empty, and a bot that was silent for a day is forgotten. What the admin sets and the
//   counts per day are in lib/control.js, and survive a restart when a database is connected (lib/keep.js).
//   Only the holder of ADMIN_PASSWORD (set on the host) can read it. Without that variable the page is switched off.
// The signals come from code anybody can read, so they can be faked: the numbers are a good estimate, not proof.
const crypto = require('crypto');
const { Control } = require('./control');
const { Media } = require('./media');

const ONLINE_MS = 25 * 60 * 1000; // two signals and a bit: one that got lost does not make a bot look offline
const DAY_MS = 24 * 60 * 60 * 1000;
const SAMPLE_MS = 10 * 60 * 1000;
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_BOTS = 10000;
const MAX_ROWS = 1000; // sent to the page
const MIN_PASSWORD = 12;
const COOKIE = 'safful_admin';

const sha = (t) => crypto.createHash('sha256').update(String(t)).digest();
const plain = (t, max) => (typeof t === 'string' ? t.replace(/\p{C}/gu, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const refuse = (status, message) => Object.assign(new Error(message), { status, shown: true });

class Online {
  constructor({ password = process.env.ADMIN_PASSWORD, now = Date.now, control = null, media = null } = {}) {
    this.password = String(password || '').trim();
    this.now = now;
    this.since = now();
    this.bots = new Map(); // hash of the id -> { name, username, version, first, last }
    this.samples = []; // [time, bots online], every 10 minutes for a day
    this.sessions = new Map(); // hash of the cookie -> until
    this.control = control || new Control({ now });
    this.control.bots = () => this.bots;
    this.media = media || new Media({ now, env: '' });
  }

  get on() { return this.password.length >= MIN_PASSWORD; }

  ping(body) {
    if (!this.on) return { ok: true }; // nobody can read it, so nothing is kept
    if (!/^[0-9a-f]{32}$/.test(String(body.id || ''))) throw refuse(400, 'not a bot');
    const key = sha(body.id).toString('hex').slice(0, 12);
    if (this.control.blocks(key)) return { ok: true }; // it is not told
    if (body.gone === true) {
      this.bots.delete(key);
      return { ok: true };
    }
    if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(String(body.version || ''))) throw refuse(400, 'not a bot');
    const old = this.bots.get(key);
    if (!old && this.bots.size >= MAX_BOTS) throw refuse(503, 'full');
    const username = plain(body.username, 40).replace(/^@/, '');
    const bot = {
      name: plain(body.name, 40),
      username: /^[A-Za-z0-9._]{1,40}$/.test(username) ? username : '',
      version: body.version,
      first: old ? old.first : this.now(),
      last: this.now(),
    };
    this.bots.set(key, bot);
    return { ok: true, ...this.control.heard(key, body, bot) };
  }

  // a bot asks what is in an Instagram post. Only bots that are in the list and not blocked
  async find(body) {
    const key = sha(body.id).toString('hex').slice(0, 12);
    if (!this.on || !this.bots.has(key) || this.control.blocks(key)) throw refuse(403, 'This bot is not known yet.');
    return this.media.find(key, body.link);
  }

  count() {
    let n = 0;
    for (const b of this.bots.values()) if (this.now() - b.last < ONLINE_MS) n += 1;
    return n;
  }

  sweep() {
    const now = this.now();
    for (const [k, b] of this.bots) if (now - b.last >= DAY_MS) this.bots.delete(k);
    for (const [k, until] of this.sessions) if (until <= now) this.sessions.delete(k);
    const last = this.samples[this.samples.length - 1];
    if (this.on && (!last || now - last[0] >= SAMPLE_MS)) this.samples.push([now, this.count()]);
    while (this.samples.length && now - this.samples[0][0] > DAY_MS) this.samples.shift();
    if (this.on) this.control.sweep(this.count());
    this.media.sweep();
  }

  // ---- the admin
  login(password) {
    if (!this.on) throw refuse(503, `The admin page is switched off. Set ADMIN_PASSWORD (at least ${MIN_PASSWORD} characters) on the host.`);
    if (!crypto.timingSafeEqual(sha(typeof password === 'string' ? password.trim() : ''), sha(this.password))) throw refuse(401, 'That password is not right.');
    const token = crypto.randomBytes(32).toString('base64url');
    this.sessions.set(sha(token).toString('hex'), this.now() + SESSION_MS);
    return token;
  }

  session(req) {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(req.headers.cookie || '');
    const key = m ? sha(m[1]).toString('hex') : '';
    if (!key || !((this.sessions.get(key) || 0) > this.now())) throw refuse(401, 'Sign in first.');
    return key;
  }

  logout(req) {
    try { this.sessions.delete(this.session(req)); } catch (err) { /* was not signed in */ }
    return { ok: true };
  }

  async view(req, store) {
    this.session(req);
    await this.control.look();
    const now = this.now();
    const all = [...this.bots].map(([key, b]) => ({ key, ...b, online: now - b.last < ONLINE_MS }));
    all.sort((a, b) => Number(b.online) - Number(a.online) || (a.online ? b.first - a.first : b.last - a.last));
    const versions = new Map();
    for (const b of all) if (b.online) versions.set(b.version, (versions.get(b.version) || 0) + 1);
    const newer = (a, b) => b[0].localeCompare(a[0], undefined, { numeric: true });
    return {
      now,
      since: this.since,
      online: all.filter((b) => b.online).length,
      day: all.length,
      versions: [...versions].sort(newer),
      samples: [...this.samples, [now, this.count()]],
      bots: all.slice(0, MAX_ROWS),
      control: this.control.view(all, store),
      media: this.media.view(),
    };
  }

  async act(req, body, store) {
    this.session(req);
    await this.control.look();
    if (/^keys\./.test(String(body.do))) await this.media.act(body);
    else await this.control.act(body, { store, bots: this.bots });
    return this.view(req, store);
  }
}

module.exports = { Online, COOKIE, SESSION_MS, ONLINE_MS, MIN_PASSWORD };
