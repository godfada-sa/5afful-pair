'use strict';
// A small memory that survives a restart of the site, for the admin's choices and the counts per day.
// The free host has no disk, so it is an Upstash Redis database, reached over HTTPS (UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN).
// Without those two the site works the same, and starts empty after every restart.
class Keep {
  constructor({ url = process.env.UPSTASH_REDIS_REST_URL, token = process.env.UPSTASH_REDIS_REST_TOKEN, fetchImpl = (...a) => fetch(...a) } = {}) {
    this.url = String(url || '').trim().replace(/\/+$/, '');
    this.token = String(token || '').trim();
    this.fetch = fetchImpl;
  }

  get on() { return /^https:\/\//i.test(this.url) && this.token.length > 0; }

  async ask(command) {
    const res = await this.fetch(this.url, { method: 'POST', headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' }, body: JSON.stringify(command), signal: AbortSignal.timeout(10000) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || out.error) throw new Error(`the database answered with error ${res.status}`); // never its text: it can hold the command
    return out.result;
  }

  // null = nothing saved yet; an error = could not be read (that must never look like "nothing saved")
  async read(key) {
    const text = await this.ask(['GET', `safful:${key}`]);
    return text === null || text === undefined ? null : JSON.parse(text);
  }

  async write(key, value) { await this.ask(['SET', `safful:${key}`, JSON.stringify(value)]); }
}

module.exports = { Keep };
