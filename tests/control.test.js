'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('../server');
const { Online } = require('../lib/online');
const { Control } = require('../lib/control');
const { Keep } = require('../lib/keep');

const PASS = 'a-long-test-password';
const ID = (n) => String(n).padStart(32, '0');
// a pretend Upstash
function database() {
  const data = new Map(); const db = { data, down: false };
  db.keep = () => new Keep({ url: 'https://db.test', token: 'x', fetchImpl: async (u, o) => {
    if (db.down) throw new Error('down');
    const [cmd, k, v] = JSON.parse(o.body); if (cmd === 'SET') data.set(k, v);
    return { ok: true, json: async () => ({ result: cmd === 'GET' ? data.get(k) ?? null : 'OK' }) };
  } });
  return db;
}
async function start({ keep, clock = { t: Date.UTC(2026, 11, 21, 8) }, latest = '1.7.0' } = {}) {
  const control = new Control({ keep, now: () => clock.t, latest: async () => latest });
  const online = new Online({ password: PASS, now: () => clock.t, control });
  const app = createServer({ log: () => {}, online });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, body, headers = {}) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie') }; };
  const get = async (path, headers = {}) => { const r = await fetch(base + path, { headers }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const cookie = (await post('/api/admin/login', { password: PASS })).cookie.split(';')[0];
  return { control, online, clock, post, get, cookie,
    ping: async (n, o = {}) => (await post('/api/bot/ping', { id: ID(n), version: '1.6.0', up: 'auto', starts: 1, ...o })).body,
    act: (what, o = {}) => post('/api/admin/do', { do: what, ...o }, { cookie }),
    see: async () => (await get('/api/admin/bots', { cookie })).body,
    stop: () => new Promise((r) => { app.server.closeAllConnections(); app.server.close(r); }) };
}
const using = (o, fn) => async () => { const s = await start(o); try { await fn(s); } finally { await s.stop(); } };

test('the buttons need the admin', using({}, async (s) => {
  assert.strictEqual((await s.post('/api/admin/do', { do: 'news.send', text: 'x' })).status, 401);
  assert.strictEqual((await s.act('nothing')).status, 400); assert.strictEqual((await s.act('constructor')).status, 400);
}));

test('an update goes out in stages, and only to bots that take it', using({}, async (s) => {
  for (let i = 1; i <= 20; i++) await s.ping(i);
  await s.ping(30, { up: 'ask' }); await s.ping(31, { up: 'shared' }); await s.ping(32, { up: undefined, version: '1.5.0' });
  assert.deepStrictEqual((await s.see()).control.behind, { auto: 20, ask: 1, old: 1 });
  assert.strictEqual((await s.act('update.start', { stage: 10 })).status, 200);
  const round = async () => { let n = 0; for (let i = 1; i <= 20; i++) if ((await s.ping(i)).update === '1.7.0') n += 1; return n; };
  assert.strictEqual(await round(), 2); assert.strictEqual(await round(), 2, 'the same two');
  assert.strictEqual((await s.ping(30, { up: 'ask' })).update, '1.7.0'); assert.ok(!(await s.ping(31, { up: 'shared' })).update); assert.ok(!(await s.ping(32, { up: undefined })).update);
  await s.act('update.stage', { stage: 50 }); assert.strictEqual(await round(), 10);
  await s.ping(1, { version: '1.7.0' });
  let r = (await s.see()).control.rollout; assert.deepStrictEqual([r.given, r.done, r.waiting, r.failed, r.left], [10, 1, 9, 0, 10]);
  await s.act('update.stop'); assert.strictEqual(await round(), 0);
  await s.act('update.go'); await s.act('update.stage', { stage: 100 }); assert.strictEqual(await round(), 20);
}));

test('an update that breaks bots stops by itself, and going on is the choice of the admin', using({}, async (s) => {
  for (let i = 1; i <= 4; i++) await s.ping(i);
  await s.act('update.start', { stage: 100 }); for (let i = 1; i <= 4; i++) await s.ping(i);
  const fail = { fail: { to: '1.7.0', why: 'crash' } };
  assert.strictEqual((await s.ping(1, fail)).update, '1.7.0'); assert.ok(!(await s.ping(2, fail)).update);
  const v = (await s.see()).control; assert.strictEqual(v.rollout.state, 'stopped'); assert.match(v.rollout.why, /2 of 4/); assert.strictEqual(v.problems.bots.length, 2);
  await s.act('update.go'); assert.strictEqual((await s.ping(3)).update, '1.7.0'); await s.ping(2, fail); assert.strictEqual((await s.see()).control.rollout.state, 'running');
}));

test('one bot alone, and what cannot be done', using({}, async (s) => {
  await s.ping(1); await s.ping(2, { up: 'ask' }); await s.ping(3, { version: '1.7.0' });
  const key = async (f) => (await s.see()).bots.find(f).key;
  assert.strictEqual((await s.act('update.one', { key: await key((b) => b.up === 'ask') })).status, 409);
  assert.strictEqual((await s.act('update.one', { key: await key((b) => b.version === '1.7.0') })).status, 409);
  assert.strictEqual((await s.act('update.one', { key: 'x' })).status, 404);
  await s.ping(4, { fail: { to: '1.7.0', why: 'crash' } }); assert.strictEqual((await s.act('update.one', { key: await key((b) => b.fail) })).status, 409);
  assert.strictEqual((await s.act('update.one', { key: await key((b) => b.up === 'auto' && b.version === '1.6.0' && !b.fail) })).status, 200);
  assert.strictEqual((await s.ping(1)).update, '1.7.0'); await s.ping(1, { version: '1.7.0' }); assert.deepStrictEqual(s.control.set.solo, {});
}));

test('news, paused commands, the notice and the plugin store', using({}, async (s) => {
  assert.strictEqual((await s.act('news.send', { text: '  ' })).status, 400);
  await s.act('news.send', { text: 'New\nversion' }); const got = await s.ping(1); assert.strictEqual(got.news.text, 'New\nversion');
  await s.ping(1, { news: got.news.id }); assert.strictEqual((await s.see()).control.news.got, 1);
  s.clock.t += 73 * 3600000; s.online.sweep(); assert.ok(!(await s.ping(1)).news, 'old news ends');
  await s.post('/api/admin/login', { password: PASS }).then((r) => { s.c2 = r.cookie.split(';')[0]; });
  const act = (w, o) => s.post('/api/admin/do', { do: w, ...o }, { cookie: s.c2 });
  assert.strictEqual((await act('pause.add', { name: '.update' })).status, 400); assert.strictEqual((await act('pause.add', { name: 'a b' })).status, 400);
  await act('pause.add', { name: '.Song', why: 'fixing' }); assert.deepStrictEqual((await s.ping(1)).pause, [{ name: 'song', why: 'fixing' }]);
  await act('pause.remove', { name: 'song' }); assert.deepStrictEqual((await s.ping(1)).pause, []);
  await act('notice.set', { text: 'Maintenance tonight' }); assert.strictEqual((await s.get('/api/status')).body.announcement.text, 'Maintenance tonight');
  await act('notice.set', { text: '' }); assert.strictEqual((await s.get('/api/status')).body.announcement, null);
  await act('store.set', { id: 'kudos', hidden: true }); await act('store.set', { id: 'quick-vote', featured: true });
  const list = (await s.get('/api/store')).body.plugins; assert.ok(!list.some((p) => p.id === 'kudos')); assert.strictEqual(list[0].id, 'quick-vote'); assert.strictEqual(list[0].featured, true);
  assert.strictEqual((await s.get('/store/kudos/index.js')).status, 404); assert.strictEqual((await act('store.set', { id: 'nope' })).status, 404);
}));

test('a blocked bot is gone, stays gone, and can come back', using({}, async (s) => {
  await s.ping(1, { name: 'Spam' }); const key = (await s.see()).bots[0].key;
  await s.act('block.add', { key }); assert.strictEqual((await s.see()).bots.length, 0);
  assert.deepStrictEqual(await s.ping(1), { ok: true }); const v = await s.see(); assert.strictEqual(v.bots.length, 0); assert.strictEqual(v.control.blocked[0].name, 'Spam');
  await s.act('block.remove', { key }); await s.ping(1); assert.strictEqual((await s.see()).bots.length, 1);
}));

test('command counts and days: odd numbers and names are left out', using({}, async (s) => {
  await s.ping(1, { used: { song: [10, 4], menu: [5, 0], 'Bad Name': [1, 0], x: 'no', y: [-4, 1], constructor: [1, 0], big: [1e9, 1e9] } });
  await s.ping(2, { used: { song: [10, 4] } });
  let c = (await s.see()).control; const of = (n) => c.commands.find((x) => x.name === n);
  assert.deepStrictEqual([of('song').n, of('song').bad, of('menu').n, of('big').n, of('constructor').n], [20, 8, 5, 500, 1]); assert.ok(!of('Bad Name') && !of('x'));
  assert.ok(c.problems.commands.some((x) => x.name === 'song') && !c.problems.commands.some((x) => x.name === 'menu'));
  s.online.sweep(); s.clock.t += 86400000 / 3; await s.ping(1); await s.ping(1);
  assert.deepStrictEqual(c = (await s.see()).control.days, [{ day: '2026-12-21', fresh: 2, seen: 2, peak: 2 }]);
  s.clock.t += 86400000 / 3; s.clock.t += 3600000; await s.ping(1); await s.ping(3);
  assert.deepStrictEqual(s.control.view([], { plugins: [] }).days.at(-1), { day: '2026-12-22', fresh: 1, seen: 2, peak: 0 });
}));

test('with a database everything is there again after a restart', async () => {
  const db = database(); const clock = { t: Date.UTC(2026, 11, 21, 8) };
  let s = await start({ keep: db.keep(), clock }); await s.control.load();
  await s.ping(1, { used: { song: [3, 0] } }); await s.act('pause.add', { name: 'song' }); await s.act('update.start', { stage: 100 }); await s.ping(1); await s.control.save('stats'); await s.stop();
  s = await start({ keep: db.keep(), clock }); await s.control.load();
  try {
    const a = await s.ping(1); assert.deepStrictEqual([a.update, a.pause[0].name], ['1.7.0', 'song']);
    const c = (await s.see()).control; assert.deepStrictEqual([c.kept, c.total, c.days[0].fresh, c.days[0].seen, c.commands[0].n], [true, 1, 1, 1, 3]);
  } finally { await s.stop(); }
});

test('a database that is away never wipes what is saved', async () => {
  const db = database(); db.data.set('safful:admin', JSON.stringify({ paused: { song: { at: 1, why: '' } } })); db.down = true;
  const s = await start({ keep: db.keep() }); await s.control.load();
  try {
    assert.deepStrictEqual(await s.ping(1), { ok: true }, 'a bot is not told anything it could misread');
    assert.strictEqual((await s.act('notice.set', { text: 'x' })).status, 503);
    db.down = false; s.online.sweep(); await s.control.loading; assert.strictEqual((await s.ping(1)).pause[0].name, 'song');
    db.down = true; const r = await s.act('notice.set', { text: 'x' }); assert.match(r.body.control.trouble, /not be saved|could not be saved/);
  } finally { await s.stop(); }
});

test('a message to one owner: only that bot, once, and none gets lost next to a message to all', using({}, async (s) => {
  await s.ping(1, { name: 'A' }); await s.ping(2, { name: 'B' }); await s.ping(3, { name: 'Old', up: undefined });
  const key = async (n) => (await s.see()).bots.find((b) => b.name === n).key; const k = await key('A');
  assert.strictEqual((await s.act('news.one', { key: k, text: ' ' })).status, 400); assert.strictEqual((await s.act('news.one', { key: 'x', text: 'a' })).status, 404);
  assert.strictEqual((await s.act('news.one', { key: await key('Old'), text: 'a' })).status, 409);
  await s.act('news.one', { key: k, text: 'only you' }); await s.act('news.send', { text: 'all' });
  const one = (await s.ping(1)).news; assert.strictEqual(one.text, 'only you'); assert.strictEqual((await s.ping(2)).news.text, 'all');
  const two = (await s.ping(1, { news: one.id })).news; assert.strictEqual(two.text, 'all'); assert.ok(!(await s.ping(1, { news: two.id })).news);
  assert.strictEqual((await s.see()).control.direct[k].got, true);
  await s.act('news.cancel', { key: k }); assert.deepStrictEqual((await s.see()).control.direct, {});
  await s.act('news.one', { key: k, text: 'later' }); s.clock.t += 73 * 3600000; s.online.sweep(); assert.deepStrictEqual(s.control.set.direct, {});
}));

test('try again: with a number, once, and only for a bot that can', using({}, async (s) => {
  const fail = { to: '1.7.0', why: 'crash', note: 'TypeError\nat core/x.js:4' };
  await s.ping(1, { fail }); const k = (await s.see()).bots[0].key; assert.strictEqual((await s.see()).bots[0].fail.note, 'TypeErrorat core/x.js:4');
  assert.strictEqual((await s.act('update.again', { key: k })).status, 409, 'too old');
  await s.ping(1, { again: 0 }); assert.strictEqual((await s.act('update.again', { key: k })).status, 409, 'no trouble');
  await s.ping(1, { fail, again: 0, up: 'ask' }); assert.strictEqual((await s.act('update.again', { key: k })).status, 409, 'its owner decides');
  await s.ping(1, { fail, again: 0 }); assert.strictEqual((await s.act('update.again', { key: k })).status, 200);
  const a = await s.ping(1, { fail, again: 0 }); assert.strictEqual(a.update, '1.7.0'); assert.ok(a.again > 0);
  assert.strictEqual((await s.ping(1, { again: a.again })).update, '1.7.0', 'still busy with it');
  assert.ok(!(await s.ping(1, { fail, again: a.again })).update, 'crashed again: over'); assert.deepStrictEqual([s.control.set.solo, s.control.set.again], [{}, {}]);
  assert.strictEqual((await s.act('update.again', { key: k })).status, 200); assert.ok((await s.ping(1, { fail, again: a.again })).again > a.again);
}));

test('an old order for one bot does not keep it from the next update', using({}, async (s) => {
  await s.ping(1); const k = (await s.see()).bots[0].key; await s.act('update.one', { key: k });
  s.control.latest = { version: '1.8.0', at: s.clock.t }; await s.act('update.start', { stage: 100 });
  assert.strictEqual((await s.ping(1)).update, '1.8.0');
}));
