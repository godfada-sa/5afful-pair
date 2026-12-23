'use strict';
// What the admin can do for all bots, and what the bots (1.6.0 and later) tell about their health.
//
// A bot asks every 10 minutes and gets back at most these THREE fixed things, never code, a link to run or a command:
//   update  a version number. The bot installs it from the official GitHub repo, and only if auto-update is on. Off = its owner gets a message.
//   news    a message for the owner of the bot (to all owners, or to one)
//   pause   commands that are broken right now
// With `update` can come `again`: the admin's number for "try that version once more, although you crashed on it" (bots 1.6.8 and later).
// (and the plugin store and the notice of this site, which bots do not need to be told about)
//
// Updates go out in stages: a tenth of the bots, half, all. A stage is a number of bots, given out as they ask. If two bots or more could
// not take the update (and that is a fifth of those that got it), it stops by itself.
const REPO = 'godfada-sa/5AFFUL-BOT-V6';
const LATEST_MS = 5 * 60 * 1000;
const NEWS_MS = 3 * 24 * 60 * 60 * 1000;
const SAVE_MS = 10 * 60 * 1000;
const DAYS = 90;
const USED_DAYS = 30;
const MAX_KNOWN = 50000;
const MAX_DIRECT = 500; // messages to one owner that are kept
const MAX_NAMES = 600; // command names per day
const STAGES = [10, 50, 100];
const NEVER_PAUSE = new Set(['update', 'autoupdate', 'restart', 'menu', 'help', 'repair', 'dashboard']);
const RE_CMD = /^[a-z0-9][a-z0-9_-]{0,29}$/;
const RE_VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;

const refuse = (status, message) => Object.assign(new Error(message), { status, shown: true });
const parts = (v) => String(v).split('.').map(Number);
const newer = (a, b) => { const x = parts(a); const y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const text = (t, max, lines) => (typeof t === 'string' ? t.replace(/\r\n?/g, '\n').replace(lines ? /[^\P{C}\n\u200d]/gu : /\p{C}/gu, '').trim() : '').slice(0, max);
const empty = () => ({ rollout: null, solo: {}, again: {}, direct: {}, news: null, paused: {}, store: {}, notice: null, blocked: {} });

async function githubLatest() {
  const res = await fetch(`https://raw.githubusercontent.com/${REPO}/main/package.json?t=${Date.now()}`, { headers: { 'user-agent': '5AFFUL-Pair-Site' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`GitHub answered with error ${res.status}`);
  return String((await res.json()).version || '');
}

class Control {
  constructor({ keep = { on: false }, now = Date.now, latest = githubLatest, log = () => {} } = {}) {
    Object.assign(this, { keep, now, askLatest: latest, log });
    this.latest = { version: '', at: 0 };
    this.set = empty();
    this.known = new Set(); // every bot ever seen (its short hash), to tell a new one from an old one
    this.days = {}; // day -> { fresh, seen, peak, used: { command: [times, failed] } }
    this.today = new Set(); // seen today
    this.ready = !keep.on; // what was saved must be read first: before that nothing is changed or saved
    this.savedAt = now();
    this.dirty = false;
    this.saving = Promise.resolve();
    this.trouble = '';
    if (keep.on) this.load();
  }

  async load() {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        const [set, stats] = await Promise.all([this.keep.read('admin'), this.keep.read('stats')]);
        if (set) this.set = { ...empty(), ...set };
        if (stats) {
          for (const k of String(stats.known || '').match(/.{12}/g) || []) this.known.add(k);
          for (const [d, v] of Object.entries(stats.days || {})) this.days[d] = this.days[d] ? { ...v, seen: Math.max(v.seen, this.days[d].seen), peak: Math.max(v.peak, this.days[d].peak) } : v;
          if (stats.day === dayOf(this.now())) for (const k of String(stats.today || '').match(/.{12}/g) || []) this.today.add(k);
        }
        this.ready = true;
        this.trouble = '';
      } catch (err) {
        this.trouble = 'The database cannot be reached.';
        this.log(`[admin] saved data could not be read: ${err.message}`);
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  // one after the other, so an older copy never lands on a newer one
  save(what) {
    if (!this.keep.on || !this.ready) return this.saving;
    this.saving = this.saving.then(async () => {
      try {
        if (what !== 'stats') await this.keep.write('admin', this.set);
        if (what !== 'admin') {
          this.savedAt = this.now();
          this.dirty = false;
          await this.keep.write('stats', { known: [...this.known].join(''), days: this.days, day: dayOf(this.now()), today: [...this.today].join('') });
        }
        this.trouble = '';
      } catch (err) {
        if (what !== 'admin') this.dirty = true;
        this.trouble = 'The last change could not be saved to the database.';
        this.log(`[admin] not saved: ${err.message}`);
      }
    });
    return this.saving;
  }

  day() {
    const d = dayOf(this.now());
    if (this.dayNow !== d) {
      if (this.dayNow) this.today.clear();
      this.dayNow = d;
      const all = Object.keys(this.days).sort();
      for (const old of all.slice(0, Math.max(0, all.length - DAYS))) delete this.days[old];
      for (const old of all.slice(0, Math.max(0, all.length - USED_DAYS))) if (this.days[old]) delete this.days[old].used;
    }
    if (!this.days[d]) this.days[d] = { fresh: 0, seen: 0, peak: 0, used: {} };
    return this.days[d];
  }

  sweep(online) {
    if (!this.ready) { this.load(); return; }
    const d = this.day();
    if (online > d.peak) { d.peak = online; this.dirty = true; }
    if (this.set.news && this.now() - this.set.news.at > NEWS_MS) { this.set.news = null; this.save('admin'); }
    const old = Object.keys(this.set.direct).filter((k) => this.now() - this.set.direct[k].at > NEWS_MS);
    if (old.length) { for (const k of old) delete this.set.direct[k]; this.save('admin'); }
    if (this.dirty && this.now() - this.savedAt >= SAVE_MS) this.save('stats');
  }

  // ---- a bot reports: `bot` is its row in the list; the answer goes back to it
  heard(key, body, bot) {
    bot.up = ['auto', 'ask', 'shared'].includes(body.up) ? body.up : '';
    bot.fail = body.fail && RE_VERSION.test(body.fail.to || '') && ['crash', 'failed'].includes(body.fail.why) ? { to: body.fail.to, why: body.fail.why, note: text(body.fail.note, 160) } : null;
    bot.starts = Number.isInteger(body.starts) ? Math.min(99, Math.max(0, body.starts)) : 0;
    bot.news = Number.isInteger(body.news) ? body.news : 0;
    bot.again = Number.isInteger(body.again) ? body.again : -1; // -1: too old to try a version again
    if (!this.ready) return {};
    const d = this.day();
    if (!this.known.has(key) && this.known.size < MAX_KNOWN) { this.known.add(key); d.fresh += 1; }
    if (!this.today.has(key)) { this.today.add(key); d.seen += 1; }
    if (body.used && typeof body.used === 'object') {
      if (!d.used) d.used = {};
      for (const [name, v] of Object.entries(body.used).slice(0, 80)) {
        if (!RE_CMD.test(name) || !Array.isArray(v) || (!d.used[name] && Object.keys(d.used).length >= MAX_NAMES)) continue;
        const [n, bad] = v.map((x) => (Number.isInteger(x) && x > 0 ? Math.min(x, 500) : 0));
        const row = Object.hasOwn(d.used, name) ? d.used[name] : (d.used[name] = [0, 0]);
        row[0] += n;
        row[1] += Math.min(n, bad || 0);
      }
    }
    this.dirty = true;
    if (!bot.up) return {}; // older than 1.6.0: it does not understand any of this
    const out = { pause: Object.entries(this.set.paused).map(([name, p]) => ({ name, why: p.why })) };
    const news = this.message(key, bot);
    if (news) out.news = { id: news.at, text: news.text };
    const to = this.order(key, bot);
    if (to) out.update = to;
    if (to && this.set.again[key]) out.again = this.set.again[key].at;
    return out;
  }

  // the message this bot should send its owner now. A bot remembers only the number of the last one, so the oldest goes first
  message(key, bot) {
    const mine = this.set.direct[key];
    if (mine && !mine.got && bot.news >= mine.at) { mine.got = true; this.save('admin'); }
    return [this.set.news, mine].filter((m) => m && m.at > bot.news).sort((a, b) => a.at - b.at)[0] || null;
  }

  // every message has its own number, and a later one a higher number
  number() {
    const s = this.set;
    return Math.max(this.now(), ...[s.news, ...Object.values(s.direct)].filter(Boolean).map((m) => m.at + 1));
  }

  // the version this bot should take now, or ''
  order(key, bot) {
    const solo = this.set.solo[key];
    const again = this.set.again[key];
    // over: it has the version, it tried again and crashed again, or a newer version is out (a bot only takes the newest)
    const crashed = again && bot.again === again.at && bot.fail && bot.fail.why === 'crash' && bot.fail.to === solo;
    if (solo && (!newer(solo, bot.version) || crashed || (this.latest.version && newer(this.latest.version, solo)))) {
      delete this.set.solo[key];
      delete this.set.again[key];
      this.save('admin');
    } else if (solo) return solo;
    const r = this.set.rollout;
    if (!r || r.state !== 'running') return '';
    if (r.given.includes(key)) {
      if (bot.fail && bot.fail.to === r.version) this.judge();
      return r.state === 'running' && newer(r.version, bot.version) ? r.version : '';
    }
    if (!newer(r.version, bot.version) || bot.up === 'shared') return '';
    if (bot.up === 'ask') return r.version; // its owner only gets a message, so it needs no stage
    if (r.given.length >= this.room(r)) return '';
    r.given.push(key);
    this.save('admin');
    return r.version;
  }

  room(r) {
    let n = r.given.length;
    const given = new Set(r.given);
    for (const [k, b] of this.bots()) if (!given.has(k) && b.up === 'auto' && newer(r.version, b.version)) n += 1;
    return Math.max(1, Math.ceil((n * r.stage) / 100));
  }

  failed(r) {
    const given = new Set(r.given);
    let n = 0;
    for (const [k, b] of this.bots()) if (given.has(k) && b.fail && b.fail.to === r.version && newer(r.version, b.version)) n += 1;
    return n;
  }

  judge() {
    const r = this.set.rollout;
    const bad = this.failed(r);
    if (r.sure || bad < 2 || bad / r.given.length < 0.2) return;
    r.state = 'stopped';
    r.why = `Stopped by itself: ${bad} of ${r.given.length} bots could not take it.`;
    this.save('admin');
  }

  // ---- the admin's buttons
  act(body, { store, bots }) {
    if (!this.ready) throw refuse(503, 'The database cannot be reached right now, so nothing was changed. Try again in a minute.');
    const s = this.set;
    const now = this.now();
    const version = () => {
      if (!RE_VERSION.test(this.latest.version)) throw refuse(503, 'GitHub could not be reached to see the newest version. Try again in a minute.');
      return this.latest.version;
    };
    const stage = () => { if (!STAGES.includes(body.stage)) throw refuse(400, 'Choose how many bots.'); return body.stage; };
    const running = () => { if (!s.rollout) throw refuse(409, 'There is no update going out.'); return s.rollout; };
    const plugin = () => { const p = store.plugins.find((x) => x.id === body.id); if (!p) throw refuse(404, 'That plugin is not in the store.'); return p.id; };
    const does = {
      'update.start': () => { if (s.rollout && s.rollout.state === 'running') throw refuse(409, 'An update is going out already.'); s.rollout = { version: version(), stage: stage(), state: 'running', at: now, why: '', given: [] }; },
      'update.stage': () => { const r = running(); const n = stage(); if (r.state !== 'running') throw refuse(409, 'The update is stopped.'); r.stage = Math.max(r.stage, n); },
      'update.stop': () => { const r = running(); r.state = 'stopped'; r.why = 'You stopped it.'; s.solo = {}; s.again = {}; },
      'update.go': () => { const r = running(); r.sure = r.state === 'stopped' && /^Stopped by itself/.test(r.why); r.state = 'running'; r.why = ''; },
      'update.end': () => { running(); s.rollout = null; },
      'update.one': () => {
        const b = bots.get(String(body.key));
        if (!b) throw refuse(404, 'That bot is not in the list any more.');
        if (b.up !== 'auto') throw refuse(409, b.up ? 'The owner of this bot switched auto-update off.' : 'This bot is too old for the button. Its owner has to send .update now once.');
        if (!newer(version(), b.version)) throw refuse(409, 'This bot has the newest version.');
        if (b.fail && b.fail.why === 'crash' && b.fail.to === version()) throw refuse(409, 'This bot crashed on that version and does not take it again. It gets the next one.');
        s.solo[String(body.key)] = version();
      },
      'update.again': () => {
        const key = String(body.key);
        const b = bots.get(key);
        if (!b) throw refuse(404, 'That bot is not in the list any more.');
        if (!b.fail || b.fail.to !== version()) throw refuse(409, 'This bot has no trouble with the newest version.');
        if (b.up !== 'auto') throw refuse(409, 'The owner of this bot switched auto-update off.');
        if (!(b.again >= 0)) throw refuse(409, 'This bot is too old for the button. Its owner has to send .update now.');
        s.solo[key] = version();
        s.again[key] = { at: Math.max(now, b.again + 1) };
      },
      'news.one': () => {
        const key = String(body.key);
        const b = bots.get(key);
        const t = text(body.text, 800, true);
        if (!b) throw refuse(404, 'That bot is not in the list any more.');
        if (!t) throw refuse(400, 'Write a message first.');
        if (!b.up) throw refuse(409, 'This bot is too old for messages. It needs version 1.6.0 or later.');
        if (Object.keys(s.direct).length >= MAX_DIRECT && !s.direct[key]) throw refuse(400, 'Too many messages are waiting. Try again tomorrow.');
        s.direct[key] = { at: this.number(), text: t };
      },
      'news.cancel': () => { delete s.direct[String(body.key)]; },
      'news.send': () => { const t = text(body.text, 800, true); if (!t) throw refuse(400, 'Write a message first.'); s.news = { at: this.number(), text: t }; },
      'news.stop': () => { s.news = null; },
      'pause.add': () => {
        const name = String(body.name || '').trim().toLowerCase().replace(/^[^a-z0-9]+/, '');
        if (!RE_CMD.test(name)) throw refuse(400, 'Write the name of one command, like "song".');
        if (NEVER_PAUSE.has(name)) throw refuse(400, `"${name}" cannot be paused: bots need it to get well again.`);
        if (Object.keys(s.paused).length >= 30 && !s.paused[name]) throw refuse(400, 'Thirty commands is the most.');
        s.paused[name] = { at: now, why: text(body.why, 120) };
      },
      'pause.remove': () => { delete s.paused[String(body.name)]; },
      'store.set': () => {
        const id = plugin();
        const v = { hidden: body.hidden === true, featured: body.featured === true && body.hidden !== true };
        if (v.hidden || v.featured) s.store[id] = v; else delete s.store[id];
      },
      'notice.set': () => { const t = text(body.text, 200); s.notice = t ? { at: now, text: t } : null; },
      'block.add': () => {
        const key = String(body.key);
        const b = bots.get(key);
        if (!b) throw refuse(404, 'That bot is not in the list any more.');
        if (Object.keys(s.blocked).length >= 5000) throw refuse(400, 'The block list is full.');
        s.blocked[key] = { at: now, name: b.name || b.username || '' };
        delete s.solo[key];
        delete s.again[key];
        delete s.direct[key];
        if (s.rollout) s.rollout.given = s.rollout.given.filter((k) => k !== key);
        bots.delete(key);
      },
      'block.remove': () => { delete s.blocked[String(body.key)]; },
    };
    if (!Object.hasOwn(does, String(body.do))) throw refuse(400, 'That button does not exist.');
    does[body.do]();
    return this.save('admin');
  }

  // ---- for the page
  async look() {
    if (this.now() - this.latest.at < LATEST_MS && this.latest.version) return;
    try {
      const v = await this.askLatest();
      if (RE_VERSION.test(v)) this.latest = { version: v, at: this.now() };
    } catch (err) {
      this.log(`[admin] newest version: ${err.message}`);
    }
  }

  view(all, store) {
    const s = this.set;
    const on = all.filter((b) => b.online);
    const latest = this.latest.version;
    const behind = latest ? on.filter((b) => newer(latest, b.version)) : [];
    let rollout = null;
    if (s.rollout) {
      const { version, stage, state, at, why } = s.rollout;
      const given = new Set(s.rollout.given);
      const mine = all.filter((b) => given.has(b.key));
      const done = mine.filter((b) => !newer(version, b.version)).length;
      const bad = this.failed(s.rollout);
      rollout = { version, stage, state, at, why, given: given.size, done, failed: bad, waiting: Math.max(0, mine.length - done - bad), left: on.filter((b) => !given.has(b.key) && b.up === 'auto' && newer(version, b.version)).length };
    }
    const used = new Map();
    const week = dayOf(this.now() - 6 * 24 * 60 * 60 * 1000);
    for (const [d, v] of Object.entries(this.days)) if (d >= week) for (const [name, [n, bad]] of Object.entries(v.used || {})) { const r = used.get(name) || [0, 0]; used.set(name, [r[0] + n, r[1] + bad]); }
    const commands = [...used].map(([name, [n, bad]]) => ({ name, n, bad })).sort((a, b) => b.n - a.n);
    return {
      kept: this.keep.on, trouble: this.trouble,
      latest,
      behind: { auto: behind.filter((b) => b.up === 'auto').length, ask: behind.filter((b) => b.up === 'ask').length, old: behind.filter((b) => !b.up).length },
      rollout,
      news: s.news ? { ...s.news, got: all.filter((b) => b.news >= s.news.at).length, reach: on.filter((b) => b.up).length } : null,
      direct: s.direct,
      trying: Object.keys(s.again),
      paused: Object.entries(s.paused).map(([name, p]) => ({ name, ...p })),
      notice: s.notice,
      store: store.plugins.map((p) => ({ id: p.id, name: p.name, version: p.version, hidden: false, featured: false, ...s.store[p.id] })),
      blocked: Object.entries(s.blocked).map(([key, b]) => ({ key, ...b })).sort((a, b) => b.at - a.at).slice(0, 200),
      problems: {
        bots: on.filter((b) => b.fail || b.starts >= 4).slice(0, 100).map((b) => b.key),
        commands: commands.filter((c) => c.bad >= 5 && c.bad / c.n >= 0.25 && !s.paused[c.name]).sort((a, b) => b.bad - a.bad).slice(0, 10),
      },
      commands: commands.slice(0, 20),
      days: Object.entries(this.days).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, d]) => ({ day, fresh: d.fresh, seen: d.seen, peak: d.peak })),
      total: this.known.size,
    };
  }

  // the store as everybody sees it: hidden plugins are gone, featured ones come first
  storeList(store) {
    const of = (p) => this.set.store[p.id] || {};
    return store.plugins.filter((p) => !of(p).hidden).map((p) => (of(p).featured ? { ...p, featured: true } : p)).sort((a, b) => Number(!!b.featured) - Number(!!a.featured));
  }

  hidden(id) { return !!(this.set.store[id] || {}).hidden; }
  blocks(key) { return Object.hasOwn(this.set.blocked, key); }
  notice() { return this.set.notice ? { id: String(this.set.notice.at), text: this.set.notice.text } : null; }
}

module.exports = { Control, newer };
