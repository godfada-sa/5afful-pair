'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('../server');
const { Online } = require('../lib/online');

const PASS = 'a-long-test-password';
const ID = (n) => String(n).padStart(32, '0');
async function start(opts = {}) {
  const clock = { t: 1e12 };
  const online = new Online({ password: PASS, now: () => clock.t, ...opts });
  const app = createServer({ log: () => {}, online });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, body, headers = {}) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
  };
  const ping = (n, o = {}) => post('/api/bot/ping', { id: ID(n), version: '1.5.0', ...o });
  const signIn = async () => { const r = await post('/api/admin/login', { password: PASS }); return { set: r.cookie, cookie: r.cookie.split(';')[0] }; };
  const see = async (cookie) => { const r = await fetch(`${base}/api/admin/bots`, { headers: cookie ? { cookie } : {} }); return { status: r.status, body: await r.json() }; };
  return { online, clock, base, post, ping, signIn, see, stop: () => new Promise((r) => { app.server.closeAllConnections(); app.server.close(r); }) };
}

test('bots are counted, go offline by themselves, and only the admin sees them', async () => {
  const s = await start();
  try {
    await s.ping(1, { name: 'APKFX', username: '@apkfx' });
    await s.ping(2, { version: '1.6.0' });
    await s.ping(1, { name: 'APKFX', username: 'apkfx' });
    assert.strictEqual((await s.see()).status, 401);
    assert.strictEqual((await s.see('safful_admin=' + 'A'.repeat(43))).status, 401);
    const me = await s.signIn();
    assert.match(me.set, /HttpOnly; SameSite=Strict/);
    let v = (await s.see(me.cookie)).body;
    assert.deepStrictEqual([v.online, v.day, v.versions], [2, 2, [['1.6.0', 1], ['1.5.0', 1]]]);
    const b = v.bots.find((x) => x.name === 'APKFX'); assert.strictEqual(b.username, 'apkfx');
    assert.ok(!JSON.stringify(v).includes(ID(1)), 'the id of a bot is not shown');
    s.clock.t += 26 * 60000; await s.ping(2, { version: '1.6.0' });
    v = (await s.see(me.cookie)).body; assert.deepStrictEqual([v.online, v.day], [1, 2]);
    assert.strictEqual(v.bots[0].version, '1.6.0');
    await s.ping(2, { gone: true });
    v = (await s.see(me.cookie)).body; assert.deepStrictEqual([v.online, v.day], [0, 1]);
    s.clock.t += 24 * 3600000; s.online.sweep(); assert.strictEqual(s.online.bots.size, 0);
    assert.strictEqual((await s.see(me.cookie)).status, 401, 'a visit ends after 12 hours');
  } finally { await s.stop(); }
});

test('the password: wrong ones are refused and then slowed down, signing out works', async () => {
  const s = await start();
  try {
    const me = await s.signIn();
    await s.post('/api/admin/logout', {}, { cookie: me.cookie });
    assert.strictEqual((await s.see(me.cookie)).status, 401);
    for (const p of ['', 'nope', { a: 1 }, null, `${PASS}x`]) assert.strictEqual((await s.post('/api/admin/login', { password: p })).status, 401);
    assert.strictEqual((await s.post('/api/admin/login', { password: PASS })).status, 429);
  } finally { await s.stop(); }
});

test('without a password, or with a short one, the page is off and nothing is kept', async () => {
  for (const password of ['', 'short']) {
    const s = await start({ password });
    try {
      assert.strictEqual((await s.ping(1)).status, 200); assert.strictEqual(s.online.bots.size, 0);
      assert.strictEqual((await s.post('/api/admin/login', { password })).status, 503);
    } finally { await s.stop(); }
  }
});

test('odd signals: bad ids, versions and names, and too many of them', async () => {
  const s = await start();
  try {
    for (const b of [{}, { id: 'x' }, { id: ID(1) }, { id: ID(1), version: '<b>' }]) assert.strictEqual((await s.post('/api/bot/ping', b)).status, 400);
    await s.ping(1, { name: `A\u202e\n${'b'.repeat(90)}`, username: '<script>' });
    const b = [...s.online.bots.values()][0];
    assert.ok(b.name.length <= 40 && !/[\u202e\n]/.test(b.name)); assert.strictEqual(b.username, '');
    await assert.rejects(s.post('/api/bot/ping', { id: ID(1), version: '1.5.0', name: 'x'.repeat(400000) }).then((r) => { if (r.status !== 200) throw new Error('refused'); }), 'a huge message is refused');
    assert.strictEqual((await fetch(`${s.base}/api/bot/ping`, { method: 'POST', body: '{}' })).status, 415);
    const page = await fetch(`${s.base}/admin`); assert.strictEqual(page.headers.get('x-frame-options'), 'DENY'); assert.match(await page.text(), /noindex/);
  } finally { await s.stop(); }
});

test('the day chart keeps one point every ten minutes, for a day', async () => {
  const s = await start();
  try {
    await s.ping(1);
    for (let i = 0; i < 200; i++) { s.clock.t += 5 * 60000; s.online.sweep(); }
    assert.ok(s.online.samples.length <= 100 && s.online.samples.length >= 95);
    for (let i = 0; i < 300; i++) { s.clock.t += 5 * 60000; s.online.sweep(); }
    assert.ok(s.online.samples.length <= 145);
  } finally { await s.stop(); }
});
