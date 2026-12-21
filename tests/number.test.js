'use strict';
// Signing in to the dashboard with the bot's phone number.
const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('../server');
const { Dashboard } = require('../lib/dashboard');
const { NumberKeys, FIELD } = require('../lib/numberkey');

const keys = new NumberKeys('test-secret-'.repeat(4));
const NUM = '233000000001';
const MIN = 60 * 1000;

async function start({ on = keys, ...opts } = {}) {
  const clock = { t: Date.now() };
  const dashboard = new Dashboard({ holdMs: 150, idleHoldMs: 150, answerMs: 400, now: () => clock.t, keys: on, ...opts });
  const app = createServer({ log: () => {}, dashboard, keys: on });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let ip = 0;
  const post = async (path, body, headers = {}) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': `10.0.0.${ip++}`, ...headers }, body: JSON.stringify(body || {}) });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
  };
  const sync = (body, key = 'a') => post('/api/bot/sync', body, { authorization: `Bearer ${key.repeat(64)}` });
  const ask = (number = NUM) => post('/api/dash/code', { number });
  const verify = (ticket, code) => post('/api/dash/verify', { ticket, code });
  const me = async (cookie) => (await fetch(`${base}/api/dash/me`, { headers: { cookie: cookie.split(';')[0] } })).status;
  return { app, dashboard, clock, base, post, sync, ask, verify, me, stop: () => new Promise((r) => { app.server.closeAllConnections(); app.server.close(r); }) };
}
const run = (name, fn, opts) => test(name, async () => { const s = await start(opts); try { await fn(s); } finally { await s.stop(); } });
const other = (code) => String((Number(code) + 1) % 1000000).padStart(6, '0');

test('a number key only counts when this site signed it, for that number', () => {
  const key = keys.make(NUM);
  assert.strictEqual(keys.check(key).number, NUM);
  assert.strictEqual(keys.check(key.replace(NUM, '233000000002')), null);
  assert.strictEqual(keys.check(key.replace(/\.(\d{13})\./, (m, t) => `.${Number(t) + 1}.`)), null);
  assert.strictEqual(new NumberKeys('another-secret-'.repeat(3)).check(key), null);
  for (const bad of [undefined, null, {}, '', 'v1', key + 'x']) assert.strictEqual(keys.check(bad), null);
  assert.strictEqual(new NumberKeys('short').on, false);
  assert.strictEqual(new NumberKeys('').check(key), null);
});

test('a finished login carries the key of its own number, and nothing changes without a secret', async () => {
  const creds = { me: { id: `${NUM}:7@s.whatsapp.net` }, registered: true };
  const app = createServer({ log: () => {}, keys, connector: async (job, h) => { h.onLinked(creds); return { cancel() {} }; } });
  const job = await app.site.start({ method: 'qr' });
  const got = app.vault.read(job.sessionId).creds;
  assert.strictEqual(keys.check(got[FIELD]).number, NUM);
  assert.strictEqual(creds[FIELD], undefined);
  assert.strictEqual(new NumberKeys('').stamp(creds), creds);
  app.server.emit('close');
});

run('number, code, signed in: the code goes to the bot and works once', async (s) => {
  const numberKey = keys.make(NUM);
  assert.strictEqual((await s.sync({ numberKey, hold: false })).body.listen, true);
  const wait = s.sync({ numberKey, status: { version: '9' } });
  const asked = await s.ask('+233 000-000 001');
  assert.deepStrictEqual(Object.keys(asked.body).sort(), ['minutes', 'ticket']);
  const { commands } = (await wait).body;
  assert.strictEqual(commands[0].type, 'signin.code');
  const { code } = commands[0].args;
  assert.match(code, /^\d{6}$/);
  assert.strictEqual((await s.verify(asked.body.ticket, other(code))).status, 400);
  assert.strictEqual((await s.verify('x'.repeat(43), code)).status, 400, 'only in the browser that asked');
  const ok = await s.verify(asked.body.ticket, code);
  assert.match(ok.cookie, /HttpOnly; SameSite=Strict/);
  assert.strictEqual(await s.me(ok.cookie), 200);
  assert.strictEqual((await s.verify(asked.body.ticket, code)).status, 400, 'once');
});

run('nobody can find out which numbers have a bot', async (s) => {
  await s.sync({ numberKey: keys.make(NUM), hold: false });
  const known = await s.ask();
  const unknown = await s.ask('233000000099');
  assert.strictEqual(known.status, unknown.status);
  assert.deepStrictEqual(Object.keys(known.body), Object.keys(unknown.body));
  assert.deepStrictEqual((await s.verify(known.body.ticket, 'abc')).body, (await s.verify(unknown.body.ticket, 'abc')).body);
  assert.strictEqual((await s.ask()).status, (await s.ask('233000000099')).status);
});

run('five wrong codes, ten minutes, or too many requests end it', async (s) => {
  const numberKey = keys.make(NUM);
  await s.sync({ numberKey, hold: false });
  const code = async () => (await s.sync({ numberKey })).body.commands[0].args.code;
  let a = await s.ask();
  let c = await code();
  for (let i = 0; i < 5; i++) assert.strictEqual((await s.verify(a.body.ticket, other(c))).status, 400);
  assert.strictEqual((await s.verify(a.body.ticket, c)).status, 400);
  assert.strictEqual((await s.ask()).status, 429, 'one a minute');
  s.clock.t += 2 * MIN;
  a = await s.ask();
  c = await code();
  s.clock.t += 11 * MIN;
  assert.strictEqual((await s.verify(a.body.ticket, c)).status, 400);
  for (let i = 0; i < 3; i++) { assert.strictEqual((await s.ask()).status, 200); s.clock.t += 2 * MIN; }
  assert.strictEqual((await s.ask()).status, 429, 'five an hour');
});

run('a page cannot send codes itself, and one address cannot keep asking', async (s) => {
  const numberKey = keys.make(NUM);
  await s.sync({ numberKey, hold: false });
  const a = await s.ask();
  const { code } = (await s.sync({ numberKey })).body.commands[0].args;
  const { cookie } = await s.verify(a.body.ticket, code);
  assert.strictEqual((await s.post('/api/dash/run', { type: 'signin.code', args: { code: '111111' } }, { cookie: cookie.split(';')[0] })).status, 400);
  const from = { 'cf-connecting-ip': '9.9.9.9' };
  for (let i = 0; i < 10; i++) assert.strictEqual((await s.post('/api/dash/code', { number: `23300000010${i}` }, from)).status, 200);
  assert.strictEqual((await s.post('/api/dash/code', { number: '233000000200' }, from)).status, 429);
});

run('a stranger cannot take a number, and the newest login of a number wins', async (s) => {
  const old = keys.make(NUM, 1700000000000);
  const fresh = keys.make(NUM, 1800000000000);
  assert.strictEqual((await s.sync({ numberKey: old.replace(NUM, '233000000005'), hold: false }, 'e')).body.listen, false);
  assert.strictEqual(s.dashboard.bots.size, 0, 'a bad key is not even remembered');
  assert.strictEqual((await s.sync({ numberKey: fresh, hold: false }, 'b')).body.listen, true);
  assert.strictEqual((await s.sync({ numberKey: old, hold: false }, 'c')).body.listen, false);
  await s.ask();
  assert.deepStrictEqual((await s.sync({ numberKey: old }, 'c')).body.commands, []);
  assert.strictEqual((await s.sync({ numberKey: fresh }, 'b')).body.commands.length, 1);
});

run('a bot that reconnects a moment later still gets the request; one that says off does not', async (s) => {
  const numberKey = keys.make(NUM);
  const a = await s.ask();
  const { commands } = (await s.sync({ numberKey })).body;
  assert.strictEqual((await s.verify(a.body.ticket, commands[0].args.code)).status, 200);
  await s.sync({ hold: false });
  s.clock.t += 2 * MIN;
  await s.ask();
  assert.deepStrictEqual((await s.sync({ hold: false })).body.commands, []);
  assert.strictEqual(s.dashboard.numbers.size, 0);
});

run('dashboard off signs the number visit out too', async (s) => {
  const numberKey = keys.make(NUM);
  await s.sync({ numberKey, hold: false });
  const a = await s.ask();
  const { code } = (await s.sync({ numberKey })).body.commands[0].args;
  const { cookie } = await s.verify(a.body.ticket, code);
  await s.post('/api/bot/unlink', {}, { authorization: `Bearer ${'a'.repeat(64)}` });
  assert.strictEqual(await s.me(cookie), 401);
});

run('without a secret only the link works', async (s) => {
  assert.deepStrictEqual(await (await fetch(`${s.base}/api/dash/status`)).json(), { number: false });
  assert.strictEqual((await s.ask()).status, 503);
}, { on: new NumberKeys('') });
