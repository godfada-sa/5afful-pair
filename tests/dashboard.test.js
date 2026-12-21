'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { createServer } = require('../server');
const { Dashboard } = require('../lib/dashboard');

const KEY = 'a'.repeat(64);

async function start(opts = {}) {
  const app = createServer({ log: () => {}, dashboard: new Dashboard({ holdMs: 150, answerMs: 400, ...opts }) });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, body, headers = {}) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body || {}) });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
  };
  const bot = (path, body, key = KEY) => post(`/api/bot/${path}`, body, { authorization: `Bearer ${key}` });
  const signIn = async (key = KEY) => {
    const { body } = await bot('link', { status: { version: '1.0.0' } }, key);
    const res = await post('/api/dash/open', { token: body.token });
    return { token: body.token, set: res.cookie, headers: { cookie: res.cookie.split(';')[0] } };
  };
  return { app, base, post, bot, signIn, stop: () => new Promise((r) => { app.server.closeAllConnections(); app.server.close(r); }) };
}

test('a link signs in once, with a cookie no script can read', async () => {
  const s = await start();
  try {
    const me = await s.signIn();
    assert.match(me.set, /HttpOnly; SameSite=Strict/);
    assert.strictEqual((await s.post('/api/dash/open', { token: me.token })).status, 401, 'the link works once');
    const res = await fetch(`${s.base}/api/dash/me`, { headers: me.headers });
    assert.strictEqual((await res.json()).status.version, '1.0.0');
    assert.strictEqual((await fetch(`${s.base}/api/dash/me`)).status, 401);
  } finally { await s.stop(); }
});

test('a click reaches the bot and its answer comes back', async () => {
  const s = await start();
  try {
    const me = await s.signIn();
    const wait = s.bot('sync', {});
    const click = s.post('/api/dash/run', { type: 'group.set', args: { h: 'x' } }, me.headers);
    const { body } = await wait;
    assert.strictEqual(body.active, true);
    assert.strictEqual(body.commands[0].type, 'group.set');
    await s.bot('sync', { results: [{ id: body.commands[0].id, ok: true, data: { fine: 1 } }], hold: false });
    assert.deepStrictEqual((await click).body, { ok: true, data: { fine: 1 } });
  } finally { await s.stop(); }
});

test('a click on an offline bot is given up and never runs later', async () => {
  const s = await start();
  try {
    const me = await s.signIn();
    const { body } = await s.post('/api/dash/run', { type: 'restart' }, me.headers);
    assert.strictEqual(body.offline, true);
    assert.deepStrictEqual((await s.bot('sync', {})).body.commands, []);
  } finally { await s.stop(); }
});

test('one bot can never see or answer the clicks of another', async () => {
  const s = await start();
  try {
    const me = await s.signIn();
    await s.signIn('b'.repeat(64));
    const click = s.post('/api/dash/run', { type: 'status' }, me.headers);
    const other = await s.bot('sync', {}, 'b'.repeat(64));
    assert.deepStrictEqual(other.body.commands, []);
    const mine = (await s.bot('sync', {})).body.commands[0];
    await s.bot('sync', { results: [{ id: mine.id, ok: true, data: 'fake' }], hold: false }, 'b'.repeat(64));
    await s.bot('sync', { results: [{ id: mine.id, ok: true, data: 'real' }], hold: false });
    assert.strictEqual((await click).body.data, 'real');
  } finally { await s.stop(); }
});

test('unknown actions, forms and bad keys are refused', async () => {
  const s = await start();
  try {
    const me = await s.signIn();
    assert.strictEqual((await s.post('/api/dash/run', { type: 'eval' }, me.headers)).status, 400);
    assert.strictEqual((await fetch(`${s.base}/api/dash/run`, { method: 'POST', headers: { ...me.headers, 'content-type': 'text/plain' }, body: '{}' })).status, 415);
    assert.strictEqual((await s.bot('link', {}, 'short')).status, 401);
    assert.strictEqual((await s.post('/api/dash/run', { type: 'status' })).status, 401);
  } finally { await s.stop(); }
});

test('sign-ins end after an hour without use, and when the owner closes the dashboard', async () => {
  let t = 1e12;
  const s = await start({ now: () => t });
  try {
    const me = await s.signIn();
    const status = async () => (await fetch(`${s.base}/api/dash/me`, { headers: me.headers })).status;
    assert.strictEqual(await status(), 200);
    t += 61 * 60 * 1000;
    assert.strictEqual(await status(), 401);
    const again = await s.signIn();
    await s.bot('unlink', {});
    assert.strictEqual((await fetch(`${s.base}/api/dash/me`, { headers: again.headers })).status, 401);
    assert.strictEqual((await s.bot('sync', {})).body.active, false);
  } finally { await s.stop(); }
});

test('the store lists every plugin with the right fingerprints and serves only plugin files', async () => {
  const s = await start();
  try {
    const { plugins } = await (await fetch(`${s.base}/api/store`)).json();
    assert.ok(plugins.length >= 6);
    const names = new Set();
    for (const p of plugins) {
      for (const [file, want] of [['index.js', p.files.entry], ['safful-plugin.json', p.files.manifest]]) {
        const res = await fetch(`${s.base}/store/${p.id}/${file}`);
        assert.match(res.headers.get('content-type'), /^text\/plain/);
        assert.strictEqual(crypto.createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex'), want);
      }
      for (const c of p.commands) { assert.ok(!names.has(c.name), `${c.name} is used twice`); names.add(c.name); }
    }
    assert.strictEqual((await fetch(`${s.base}/store/..%2f..%2fserver.js`)).status, 404);
    assert.strictEqual((await fetch(`${s.base}/store/kudos/package.json`)).status, 404);
  } finally { await s.stop(); }
});

test('the pages are served, compressed, and the dashboard cannot be framed', async () => {
  const s = await start();
  try {
    for (const p of ['/', '/pair', '/store', '/dashboard', '/scene3d.js']) {
      const res = await fetch(s.base + p, { headers: { 'accept-encoding': 'gzip' } });
      assert.strictEqual(res.status, 200, p);
      assert.strictEqual(res.headers.get('content-encoding'), 'gzip', p);
      await res.text();
      if (p === '/dashboard') assert.strictEqual(res.headers.get('x-frame-options'), 'DENY');
    }
  } finally { await s.stop(); }
});
