'use strict';

// staying signed in on one device: the cookie is signed with DASH_SECRET, so it outlasts restarts and idle time
const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('../server');
const { Dashboard } = require('../lib/dashboard');
const { NumberKeys } = require('../lib/numberkey');

const KEY = 'b'.repeat(64);
const SECRET = 'a-long-test-secret-that-is-not-real-0123456789';
const HOUR = 60 * 60 * 1000;

async function start({ secret = SECRET, clock } = {}) {
  const keys = new NumberKeys(secret);
  const app = createServer({ log: () => {}, keys, dashboard: new Dashboard({ holdMs: 100, idleHoldMs: 100, answerMs: 400, keys, now: () => clock.t }) });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
  };
  const bot = (path, body) => call('POST', `/api/bot/${path}`, body, { authorization: `Bearer ${KEY}` });
  return { app, call, bot, stop: () => new Promise((r) => { app.server.closeAllConnections(); app.server.close(r); }) };
}
const jar = (set) => ({ cookie: set.split(';')[0] });

async function signIn(s) {
  const { body } = await s.bot('link', { status: { version: '1.6.3' } });
  const res = await s.call('POST', '/api/dash/open', { token: body.token });
  assert.strictEqual(res.status, 200);
  return res.cookie;
}

test('a sign-in stays on the device: long cookie, no idle limit, and it outlasts a restart of the site', async () => {
  const clock = { t: Date.now() };
  let s = await start({ clock });
  let set;
  try {
    set = await signIn(s);
    assert.match(set, /Max-Age=34560000/); assert.match(set, /HttpOnly/); assert.match(set, /SameSite=Strict/);
    clock.t += 30 * HOUR; // far past the old 1-hour idle and 12-hour limits
    const me = await s.call('GET', '/api/dash/me', null, jar(set));
    assert.strictEqual(me.status, 200);
  } finally { await s.stop(); }

  s = await start({ clock }); // a restart: nothing in memory
  try {
    const me = await s.call('GET', '/api/dash/me', null, jar(set));
    assert.strictEqual(me.status, 200, 'still signed in');
    assert.strictEqual(me.body.online, false, 'the bot has not come back yet');
    const r = await s.call('POST', '/api/dash/run', { type: 'status' }, jar(set));
    assert.strictEqual(r.body.offline, true);
    // the bot comes back by itself (1.6.3 sends visit) and the click reaches it
    const sync = s.bot('sync', { visit: true, status: { version: '1.6.3' }, results: [] });
    assert.strictEqual((await sync).body.keep, true);
    const click = s.call('POST', '/api/dash/run', { type: 'status' }, jar(set));
    const next = await s.bot('sync', { visit: true, results: [] });
    assert.strictEqual(next.body.commands[0].type, 'status');
    await s.bot('sync', { visit: true, results: [{ id: next.body.commands[0].id, ok: true, data: { x: 1 } }], hold: false });
    assert.deepStrictEqual((await click).body, { ok: true, data: { x: 1 } });
  } finally { await s.stop(); }
});

test('the cookie is made new once a day while it is used', async () => {
  const clock = { t: Date.now() };
  const s = await start({ clock });
  try {
    const set = await signIn(s);
    assert.strictEqual((await s.call('GET', '/api/dash/me', null, jar(set))).cookie, null);
    clock.t += 25 * HOUR;
    const fresh = (await s.call('GET', '/api/dash/me', null, jar(set))).cookie;
    assert.match(fresh, /Max-Age=34560000/);
    assert.notStrictEqual(fresh.split(';')[0], set.split(';')[0]);
    clock.t += 390 * 24 * HOUR; // the first cookie would have run out by now, the new one not
    assert.strictEqual((await s.call('GET', '/api/dash/me', null, jar(fresh))).status, 200);
  } finally { await s.stop(); }
});

test('sign out ends that cookie, "dashboard off" ends every cookie of the bot, and a changed cookie is refused', async () => {
  const clock = { t: Date.now() };
  const s = await start({ clock });
  try {
    const a = await signIn(s);
    const b = await signIn(s);
    await s.call('POST', '/api/dash/logout', {}, jar(a));
    assert.strictEqual((await s.call('GET', '/api/dash/me', null, jar(a))).status, 401);
    assert.strictEqual((await s.call('GET', '/api/dash/me', null, jar(b))).status, 200);
    const forged = b.split(';')[0].replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    assert.strictEqual((await s.call('GET', '/api/dash/me', null, { cookie: forged })).status, 401);
    const other = b.split(';')[0].replace(/v1\.[0-9a-f]{64}/, `v1.${'c'.repeat(64)}`);
    assert.strictEqual((await s.call('GET', '/api/dash/me', null, { cookie: other })).status, 401, 'another bot id with the same signature');
    await s.bot('unlink', {});
    assert.strictEqual((await s.call('GET', '/api/dash/me', null, jar(b))).status, 401);
  } finally { await s.stop(); }
});

test('without DASH_SECRET nothing is remembered: the old 12-hour cookie', async () => {
  const clock = { t: Date.now() };
  const s = await start({ secret: '', clock });
  try {
    const set = await signIn(s);
    assert.match(set, /Max-Age=43200/);
    clock.t += 2 * HOUR;
    assert.strictEqual((await s.call('GET', '/api/dash/me', null, jar(set))).status, 401, 'one hour idle signs out');
    assert.strictEqual((await s.bot('sync', { visit: true, hold: false })).body.keep, false);
  } finally { await s.stop(); }
});
