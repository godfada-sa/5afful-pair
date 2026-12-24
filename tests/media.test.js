'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('../server');
const { Online } = require('../lib/online');
const { Control } = require('../lib/control');
const { Media, clean, pick, BOT_DAY } = require('../lib/media');
const { Keep } = require('../lib/keep');

const PASS = 'a-long-test-password';
const K = (n) => `testkey${String(n).padStart(20, '0')}`;
const post = 'https://www.instagram.com/reel/ABC/?igsh=1';
const good = { author: 'jane', medias: [{ url: 'https://cdn.test/a.mp4', type: 'video', quality: '720p' }, { url: 'https://cdn.test/b.mp4', type: 'video', quality: '1080p' }] };
async function start({ keep, env = '', answer = () => [200, good], clock = { t: Date.UTC(2026, 11, 24, 8) } } = {}) {
  const used = []; const now = () => clock.t;
  const media = new Media({ keep, env, now, fetchImpl: async (u, o) => { const key = o.headers['x-rapidapi-key']; used.push(key); const [status, body] = answer(key, JSON.parse(o.body).url); return { status, ok: status === 200, json: async () => body }; } });
  const online = new Online({ password: PASS, now, media, control: new Control({ now, latest: async () => '1.7.1' }) });
  const app = createServer({ log: () => {}, online });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const send = async (path, body, headers = {}) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie') }; };
  const cookie = (await send('/api/admin/login', { password: PASS })).cookie.split(';')[0];
  const id = '1'.padStart(32, '0');
  await send('/api/bot/ping', { id, version: '1.7.1', up: 'auto' });
  return { media, online, used, clock, send, id, act: (what, o) => send('/api/admin/do', { do: what, ...o }, { cookie }), ask: (link = post, who = id) => send('/api/bot/media', { id: who, link }), stop: () => new Promise((r) => { app.server.closeAllConnections(); app.server.close(r); }) };
}
const using = (o, fn) => async () => { const s = await start(o); try { await fn(s); } finally { await s.stop(); } };

test('only links of Instagram, always in the same form', () => {
  for (const l of [post, 'https://instagram.com/jane.d/p/ABC', 'http://m.instagram.com/tv/ABC/']) assert.strictEqual(clean(l), 'https://www.instagram.com/p/ABC/', l);
  assert.strictEqual(clean('https://www.instagram.com/stories/jane/123/?x=1'), 'https://www.instagram.com/stories/jane/123/');
  for (const l of ['https://instagram.com.evil.test/p/A/', 'https://evil.test/instagram.com/p/A', 'https://www.instagram.com/jane/', 'ftp://instagram.com/p/A', '', null, 'https://a:b@instagram.com/p/A/']) assert.strictEqual(clean(l), '', String(l));
  assert.strictEqual(pick({ type: 'multiple', medias: good.medias }).items.length, 2);
});

test('three keys go in, a bot gets the post, and no key is ever shown', using({}, async (s) => {
  assert.strictEqual((await s.ask()).status, 503, 'no key yet');
  assert.strictEqual((await s.send('/api/admin/do', { do: 'keys.add', keys: K(1) })).status, 401, 'only the admin');
  const r = await s.act('keys.add', { keys: `${K(1)},${K(2)}, ${K(3)}` });
  assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.body.media.keys.map((k) => k.state), ['ready', 'ready', 'ready']);
  assert.ok(!JSON.stringify(r.body).includes('testkey'));
  const a = await s.ask(); assert.deepStrictEqual(a.body, { items: [{ kind: 'video', url: 'https://cdn.test/b.mp4' }], username: 'jane' });
  s.used.length = 0; await s.ask('https://www.instagram.com/p/ABC/'); assert.strictEqual(s.used.length, 0, 'the same post again costs nothing');
  const left = (await s.act('keys.remove', { id: r.body.media.keys[0].id })).body.media; assert.deepStrictEqual([left.keys.length, left.used], [2, 1]);
  assert.strictEqual((await s.act('keys.add', { keys: K(2) })).status, 409); assert.strictEqual((await s.act('keys.add', { keys: 'short' })).status, 400);
}));

test('a used-up key makes way for the next, and a refused key cannot be added', using({ answer: (k) => (k === K(1) ? [429] : k === K(9) ? [403] : [200, good]) }, async (s) => {
  assert.strictEqual((await s.act('keys.add', { keys: K(9) })).status, 400);
  const r = await s.act('keys.add', { keys: `${K(1)},${K(2)}` }); assert.deepStrictEqual(r.body.media.keys.map((k) => k.state), ['used up', 'ready']);
  s.used.length = 0; assert.strictEqual((await s.ask()).status, 200); assert.deepStrictEqual(s.used, [K(2)]);
  s.clock.t += 2 * 3600000; s.used.length = 0; await s.ask(); assert.deepStrictEqual(s.used, [K(1), K(2)], 'tried again later');
}));

test('unknown and blocked bots get nothing, and one bot cannot use everything up', using({ env: K(5) }, async (s) => {
  assert.strictEqual((await s.ask(post, '2'.padStart(32, '0'))).status, 403); assert.strictEqual((await s.ask(post, null)).status, 403);
  assert.strictEqual((await s.ask('https://evil.test/p/ABC')).status, 400);
  const bot = [...s.online.bots.keys()][0]; s.media.asked.set(bot, BOT_DAY); assert.strictEqual((await s.ask()).status, 429);
  await s.act('block.add', { key: bot }); assert.strictEqual((await s.ask()).status, 403);
  assert.strictEqual((await s.act('keys.remove', { id: s.media.view().keys[0].id })).body.media.keys.length, 1, 'a key of the host stays');
}));

test('keys are there again after a restart', async () => {
  const data = new Map();
  const keep = () => new Keep({ url: 'https://db.test', token: 'x', fetchImpl: async (u, o) => { const [c, k, v] = JSON.parse(o.body); if (c === 'SET') data.set(k, v); return { ok: true, json: async () => ({ result: c === 'GET' ? data.get(k) ?? null : 'OK' }) }; } });
  let s = await start({ keep: keep() }); await s.media.load(); await s.act('keys.add', { keys: K(1) }); await s.ask(); await s.media.save(); await s.stop();
  s = await start({ keep: keep() }); await s.media.load();
  try { assert.strictEqual(s.media.view().used, 1); assert.strictEqual((await s.ask()).status, 200); } finally { await s.stop(); }
});
