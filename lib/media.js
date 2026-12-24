'use strict';
// Instagram for all bots, with the admin's RapidAPI keys ("Social Download All In One").
// The keys never leave this site: a bot (1.7.1 and later) sends the link of a post, and gets back where its pictures and videos are.
// The bot fetches those files itself, only from public addresses, and only when they really are a picture or a video.
// Links are not logged and not kept with the bot that asked. An answer is remembered for an hour, so a post many people share costs one request.
// Keys come from the admin page (kept in the database, lib/keep.js) or from RAPIDAPI_KEYS on the host.
const crypto = require('crypto');

const HOST = 'social-download-all-in-one.p.rapidapi.com';
const REST_MS = 60 * 60 * 1000; // a key that is used up or refused is left alone for an hour
const CACHE_MS = 60 * 60 * 1000;
const SAVE_MS = 10 * 60 * 1000;
const MAX_KEYS = 20;
const BOT_DAY = 60; // posts per bot in a day, so one bot cannot use everything up
const RE_KEY = /^[A-Za-z0-9_-]{20,100}$/;

const refuse = (status, message) => Object.assign(new Error(message), { status, shown: true });
const idOf = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 12);
const split = (t) => [...new Set(String(t || '').split(/[\s,;]+/).filter(Boolean))];

// only posts, reels, stories and share links of Instagram, without what is behind the "?"
function clean(raw) {
  let u = null;
  try { u = new URL(String(raw).slice(0, 500)); } catch (err) { return ''; }
  if (!/^https?:$/.test(u.protocol) || !/^(www\.|m\.)?instagram\.com$/i.test(u.hostname) || u.port || u.username) return '';
  const post = /^\/(?:[A-Za-z0-9._]+\/)?(?:reels?|p|tv)\/([A-Za-z0-9_-]+)\/?$/i.exec(u.pathname);
  if (post && !/^\/share\//i.test(u.pathname)) return `https://www.instagram.com/p/${post[1]}/`;
  return /^\/(share|stories)\/[A-Za-z0-9._/-]+$/i.test(u.pathname) ? `https://www.instagram.com${u.pathname}` : '';
}

const kindOf = (m) => {
  const type = String(m.type || ''); const ext = String(m.extension || '');
  if (/^(image|photo)$/i.test(type) || /^(jpe?g|png|webp)$/i.test(ext)) return 'image';
  return /^video$/i.test(type) || /^(mp4|mov|webm)$/i.test(ext) ? 'video' : '';
};
const quality = (m) => parseInt(String(m.quality || m.label || '').replace(/\D/g, ''), 10) || Number(m.height) || Number(m.size) || 0;
// an album has many items; otherwise the list is one item in several qualities
function pick(data) {
  const list = (Array.isArray(data && data.medias) ? data.medias : []).filter((m) => m && /^https:\/\//i.test(m.url)).map((m) => ({ kind: kindOf(m), url: m.url, q: quality(m) })).filter((m) => m.kind);
  if (!list.length) return null;
  const videos = list.filter((m) => m.kind === 'video');
  const chosen = String(data.type).toLowerCase() === 'multiple' ? list.slice(0, 20) : [(videos.length ? videos : list).sort((a, b) => b.q - a.q)[0]];
  return { items: chosen.map(({ kind, url }) => ({ kind, url })), username: String(data.author || '').slice(0, 60) };
}

class Media {
  constructor({ keep = { on: false }, now = Date.now, fetchImpl = (...a) => fetch(...a), env = process.env.RAPIDAPI_KEYS, log = () => {} } = {}) {
    Object.assign(this, { keep, now, fetch: fetchImpl, log });
    this.fixed = split(env).filter((k) => RE_KEY.test(k));
    this.set = { list: [], month: '', used: 0 };
    this.rest = new Map(); // id of a key -> { until, why }
    this.cache = new Map(); // link -> { at, answer (a promise) }
    this.asked = new Map(); // bot -> posts today
    this.ready = !keep.on;
    this.dirty = false;
    this.savedAt = now();
    this.trouble = '';
    this.saving = Promise.resolve();
    if (keep.on) this.load();
  }

  load() {
    if (this.ready) return Promise.resolve();
    if (!this.loading) {
      this.loading = this.keep.read('media').then((saved) => {
        if (saved) this.set = { ...this.set, ...saved, used: (saved.month === this.month() ? saved.used : 0) + this.set.used };
        this.ready = true;
        this.trouble = '';
      }).catch((err) => { this.trouble = 'The database cannot be reached.'; this.log(`[media] saved keys could not be read: ${err.message}`); }).finally(() => { this.loading = null; });
    }
    return this.loading;
  }

  save() {
    if (!this.keep.on || !this.ready) return this.saving;
    this.saving = this.saving.then(async () => {
      this.savedAt = this.now();
      this.dirty = false;
      try { await this.keep.write('media', this.set); this.trouble = ''; } catch (err) { this.dirty = true; this.trouble = 'The keys could not be saved to the database.'; this.log(`[media] not saved: ${err.message}`); }
    });
    return this.saving;
  }

  month() { return new Date(this.now()).toISOString().slice(0, 7); }
  keys() { return [...new Set([...this.set.list.map((k) => k.key), ...this.fixed])]; }

  sweep() {
    if (!this.ready) { this.load(); return; }
    const now = this.now();
    for (const [k, c] of this.cache) if (now - c.at > CACHE_MS) this.cache.delete(k);
    const day = new Date(now).toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.asked.clear(); }
    if (this.dirty && now - this.savedAt >= SAVE_MS) this.save();
  }

  call(key, link) {
    return this.fetch(`https://${HOST}/v1/social/autolink`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rapidapi-key': key, 'x-rapidapi-host': HOST }, body: JSON.stringify({ url: link }), signal: AbortSignal.timeout(20000) });
  }

  count() {
    if (this.set.month !== this.month()) { this.set.month = this.month(); this.set.used = 0; }
    this.set.used += 1;
    this.dirty = true;
  }

  async lookup(link) {
    for (const key of this.keys()) {
      const id = idOf(key);
      if ((this.rest.get(id) || { until: 0 }).until > this.now()) continue;
      let res = null;
      try { res = await this.call(key, link); } catch (err) { throw refuse(502, 'RapidAPI did not answer.'); }
      if ([401, 403, 429].includes(res.status)) { this.rest.set(id, { until: this.now() + REST_MS, why: res.status === 429 ? 'used up' : 'refused' }); continue; }
      this.rest.delete(id);
      this.count();
      const data = res.ok ? await res.json().catch(() => null) : null;
      const found = data && !data.error ? pick(data) : null;
      if (!found) throw refuse(404, 'RapidAPI could not open that post.');
      return found;
    }
    throw refuse(503, 'No key works right now.');
  }

  // bot: the short hash of the bot that asks
  async find(bot, raw) {
    const link = clean(raw);
    if (!link) throw refuse(400, 'Only Instagram links.');
    if (!this.keys().length) throw refuse(503, 'No key works right now.');
    const hit = this.cache.get(link);
    if (hit && this.now() - hit.at < CACHE_MS) return hit.answer;
    const n = this.asked.get(bot) || 0;
    if (n >= BOT_DAY) throw refuse(429, 'This bot asked for enough posts today.');
    this.asked.set(bot, n + 1);
    const answer = this.lookup(link);
    if (this.cache.size > 2000) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(link, { at: this.now(), answer });
    answer.catch(() => this.cache.delete(link));
    return answer;
  }

  // ---- the admin
  async act(body) {
    if (!this.ready) throw refuse(503, 'The database cannot be reached right now, so nothing was changed. Try again in a minute.');
    if (body.do === 'keys.add') {
      const fresh = split(body.keys).filter((k) => !this.keys().includes(k));
      if (!split(body.keys).length) throw refuse(400, 'Paste a key first.');
      if (!fresh.length) throw refuse(409, 'That key is in the list already.');
      if (fresh.some((k) => !RE_KEY.test(k))) throw refuse(400, 'That does not look like a RapidAPI key.');
      if (this.set.list.length + fresh.length > MAX_KEYS) throw refuse(400, `${MAX_KEYS} keys is the most.`);
      // each key is tried once, so a wrong one is found out here and not by the bots
      const said = await Promise.all(fresh.map((k) => this.call(k, 'https://www.instagram.com/instagram/').then((r) => r.status, () => 0)));
      if (said.some((s) => s === 401 || s === 403)) throw refuse(400, `RapidAPI refused ${fresh.length > 1 ? 'one of these keys' : 'this key'}. Check it, and that its account is subscribed to "Social Download All In One".`);
      for (const [i, key] of fresh.entries()) {
        if (this.keys().includes(key)) continue;
        this.set.list.push({ key, at: this.now() });
        if (said[i] === 429) this.rest.set(idOf(key), { until: this.now() + REST_MS, why: 'used up' });
      }
      return this.save();
    }
    if (body.do === 'keys.remove') {
      this.set.list = this.set.list.filter((k) => idOf(k.key) !== String(body.id));
      return this.save();
    }
    throw refuse(400, 'That button does not exist.');
  }

  // a key is never shown again, only how it ends
  view() {
    const now = this.now();
    const row = (key, host) => { const r = this.rest.get(idOf(key)); return { id: idOf(key), end: key.slice(-4), host, state: r && r.until > now ? r.why : 'ready' }; };
    const mine = this.set.list.map((k) => k.key);
    return { trouble: this.trouble, used: this.set.month === this.month() ? this.set.used : 0, keys: [...mine.map((k) => row(k, false)), ...this.fixed.filter((k) => !mine.includes(k)).map((k) => row(k, true))] };
  }
}

module.exports = { Media, clean, pick, BOT_DAY };
