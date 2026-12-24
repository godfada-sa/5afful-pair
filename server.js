// Self-hosted pairing site.
//
//   POST /api/pair                { method: "code" | "qr", number, number2, devices }  -> { job, batch }
//   GET  /api/job/<job>          -> state, code, qr, secondsLeft, sessionId, idSecondsLeft, downloads...
//   GET  /api/batch/<batch>      -> every number in the attempt, and the session IDs once all are linked
//   POST /api/batch/<batch>/retry -> start the number that failed again (the linked ones are kept)
//   GET  /api/bundle/<batch>/index.js -> the installable index.js with the session IDs inside it
//   POST /api/cancel/<job|batch> -> { ok: true }
//   GET  /api/session/<ID>       -> the creds object itself, repeatedly, for SESSION_TTL_MINUTES (5 by default)
//   GET  /healthz                -> { ok: true }   (cheap, for uptime pings)
//   GET  /api/store, /store/<id>/<file> -> the plugin store (lib/store.js)
//   POST /api/bot/*, /api/dash/* -> the dashboard relay (lib/dashboard.js)
//   POST /api/bot/media          -> what is in an Instagram post, for bots, with the admin's keys (lib/media.js)
//   POST /api/bot/ping, /api/admin/* -> which bots are online, and the admin's buttons (lib/online.js, lib/control.js)
//
// The bot only calls /api/session/<ID>, from Node (server-to-server), so that
// handler is a map lookup plus JSON. Pairing work happens before an ID exists.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');
const { Vault, canonical } = require('./lib/vault');
const { PairingSite } = require('./lib/pairing');
const { Batcher } = require('./lib/batch');
const { renderIndex, FILENAME } = require('./lib/index-template');
const { whatsappConnector, whatsappVersion } = require('./lib/connector');
const { loadStore } = require('./lib/store');
const { Dashboard, COOKIE, SESSION_MS } = require('./lib/dashboard');
const { NumberKeys } = require('./lib/numberkey');
const { Keep } = require('./lib/keep');
const { Control } = require('./lib/control');
const { Media } = require('./lib/media');
const { Online, COOKIE: ADMIN_COOKIE, SESSION_MS: ADMIN_MS } = require('./lib/online');
const VERSION = require('./package.json').version;

const PUBLIC = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
};

const PAIR_LIMIT = 8; // pairing attempts per address...
const PAIR_WINDOW = 10 * 60 * 1000; // ...in ten minutes
const SESSION_LIMIT = 20; // session downloads per address per minute (retries included)
const SESSION_WINDOW = 60 * 1000;
const CODE_LIMIT = 10; // dashboard code requests and tries per person...
const CODE_WINDOW = 10 * 60 * 1000; // ...in ten minutes
const PING_LIMIT = 600; // online signals per address in ten minutes (many bots can share one host)
const MEDIA_LIMIT = 100; // Instagram posts per address in ten minutes
const LOGIN_LIMIT = 6; // admin passwords per person...
const LOGIN_LIMIT_ALL = 300; // ...and from everybody together, in ten minutes
const MAX_JOBS = 40;

function sendJson(res, status, body, extraHeaders = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text),
    ...extraHeaders,
  });
  res.end(text);
}

function readBody(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// text files are sent compressed; each one is compressed once and kept
const zipped = new Map(); // name -> { mtime, data }
function gzip(name, file, data) {
  const mtime = fs.statSync(file).mtimeMs;
  const hit = zipped.get(name);
  if (hit && hit.mtime === mtime) return hit.data;
  const out = zlib.gzipSync(data);
  zipped.set(name, { mtime, data: out });
  return out;
}

const PAGES = { '/': 'index.html', '/pair': 'index.html', '/store': 'store.html', '/plugins': 'store.html', '/dashboard': 'dashboard.html', '/admin': 'admin.html' };

function serveStatic(req, res, pathname) {
  const name = PAGES[pathname.replace(/(.)\/$/, '$1')] || pathname.replace(/^\//, '');
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return false;
  const file = path.join(PUBLIC, name);
  let data;
  try {
    data = fs.readFileSync(file);
  } catch (err) {
    return false;
  }
  const packed = /\.(html|css|js|json|svg)$/.test(name) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (packed) data = gzip(name, file, data);
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(name)] || 'application/octet-stream',
    'Cache-Control': name.endsWith('.html') ? 'no-store' : 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    // the dashboard and the admin page must never be shown inside somebody else's page
    ...(name === 'dashboard.html' || name === 'admin.html' ? { 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' } : {}),
    ...(packed ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
    'Content-Length': data.length,
  });
  res.end(req.method === 'HEAD' ? undefined : data);
  return true;
}

// masks an ID for logs: enough to correlate, not enough to use
const mask = (id) => (id ? `${id.slice(0, 8)}…` : '-');

// One TCP connect to host:443. The site never needs this to pair; it exists so a host
// that cannot reach WhatsApp can say so instead of leaving "Linking failed" unexplained.
function probe(host, family, ms = 5000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const sock = net.connect({ host, port: 443, family, timeout: ms });
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve({ host, family, ms: Date.now() - started, ...result });
    };
    sock.once('connect', () => finish({ ok: true }));
    sock.once('timeout', () => finish({ ok: false, error: 'timeout' }));
    sock.once('error', (err) => finish({ ok: false, error: err.code || err.message }));
  });
}

// Is this host able to talk to WhatsApp at all? A job that dies before it shows a code
// is a network or refusal problem, and this says which one in a single request.
async function diagnose() {
  const out = { version: VERSION, node: process.version, addresses: {}, connects: [], egress: null };
  try {
    // the number the socket will announce, and which source answered — a 405 is decided here.
    // capped, because a host with no outbound fetch would otherwise sit through three lookups
    const wa = await Promise.race([
      whatsappVersion(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('version lookup timed out')), 12000)),
    ]);
    out.whatsapp = { version: wa.version.join('.'), source: wa.source, notes: wa.notes };
  } catch (err) {
    out.whatsapp = { version: null, error: err.message };
  }
  for (const [label, family] of [['ipv4', 4], ['ipv6', 6]]) {
    try {
      const found = await dns.promises.lookup('web.whatsapp.com', { family });
      out.addresses[label] = found.address;
    } catch (err) {
      out.addresses[label] = null;
      out.addresses[`${label}Error`] = err.code || err.message;
    }
  }
  for (const [label, family] of [['ipv4', 4], ['ipv6', 6]]) {
    const address = out.addresses[label];
    if (address) out.connects.push(await probe(address, family));
  }
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    const r = await fetch('https://api.ipify.org?format=json', { signal: ctl.signal });
    clearTimeout(timer);
    out.egress = (await r.json()).ip || null;
  } catch (err) {
    out.egress = null;
  }
  return out;
}

// How long a session ID stays readable. 5 minutes is the default; a slow phone or a
// restart in between is the usual reason to raise it. SESSION_TTL_MINUTES=10 in the
// host's environment is enough — nothing else has to change.
function sessionTtlMs() {
  const minutes = Number(process.env.SESSION_TTL_MINUTES);
  const safe = Number.isFinite(minutes) && minutes >= 1 && minutes <= 120 ? Math.round(minutes) : 5;
  return safe * 60 * 1000;
}

function createServer({ connector = whatsappConnector, log = console.log, sessionTtlMs: ttlMs = sessionTtlMs(), keys = new NumberKeys(), dashboard = new Dashboard({ keys }), store = loadStore({ log }), online = new Online({ control: new Control({ keep: new Keep(), log }), media: new Media({ keep: new Keep(), log }) }) } = {}) {
  const vault = new Vault({ ttlMs });
  const site = new PairingSite({ vault, connector, log, stamp: (creds) => keys.stamp(creds) });
  const batcher = new Batcher({ site, vault, log });
  const pairHits = new Map();
  const sessionHits = new Map();
  const codeHits = new Map();
  const pingHits = new Map();
  const loginHits = new Map();
  const mediaHits = new Map();
  const diagCache = { at: 0, value: null }; // one probe per 30s is plenty

  function limited(map, address, limit, windowMs) {
    const now = Date.now();
    const list = (map.get(address) || []).filter((at) => now - at < windowMs);
    if (list.length >= limit) {
      map.set(address, list);
      return true;
    }
    list.push(now);
    map.set(address, list);
    return false;
  }

  // keep the maps from growing without bound
  const janitor = setInterval(() => {
    const now = Date.now();
    for (const [key, list] of pairHits) {
      const kept = list.filter((at) => now - at < PAIR_WINDOW);
      if (kept.length) pairHits.set(key, kept);
      else pairHits.delete(key);
    }
    for (const [key, list] of sessionHits) {
      const kept = list.filter((at) => now - at < SESSION_WINDOW);
      if (kept.length) sessionHits.set(key, kept);
      else sessionHits.delete(key);
    }
    for (const [key, list] of codeHits) if (now - list[list.length - 1] >= CODE_WINDOW) codeHits.delete(key);
    for (const map of [pingHits, loginHits, mediaHits]) for (const [key, list] of map) if (now - list[list.length - 1] >= CODE_WINDOW) map.delete(key);
    vault.sweep();
    dashboard.sweep();
    online.sweep();
  }, 60 * 1000);
  janitor.unref?.();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    const address = (req.socket && req.socket.remoteAddress) || 'unknown';

    try {
      if (pathname === '/healthz') {
        return sendJson(res, 200, { ok: true });
      }
      if (pathname === '/health') {
        // the page reads this to say how long a session ID lasts; `version` makes a deploy visible
        return sendJson(res, 200, { ok: true, sessionMinutes: Math.round(vault.ttlMs / 60000), version: VERSION });
      }
      if (pathname === '/api/status') {
        // the page's live badge, and the notice the admin wrote
        return sendJson(res, 200, { maintenance: { on: false, message: '' }, announcement: online.control.notice() });
      }

      if (pathname === '/api/diag') {
        // "is this host able to reach WhatsApp?" — DNS, a TCP connect per family, egress IP
        const now = Date.now();
        if (!diagCache.value || now - diagCache.at > 30 * 1000) {
          diagCache.value = await diagnose();
          diagCache.at = now;
        }
        return sendJson(res, 200, diagCache.value);
      }

      if (pathname === '/api/pair' && req.method === 'POST') {
        let body = {};
        try {
          body = JSON.parse((await readBody(req)) || '{}');
        } catch (err) {
          return sendJson(res, 400, { error: 'Send a JSON body.' });
        }
        const method = body.method === 'qr' ? 'qr' : 'code';
        const devices = body.devices === 2 || body.devices === '2' ? 2 : 1;
        const number = String(body.number || '').replace(/\D/g, '');
        const number2 = String(body.number2 || '').replace(/\D/g, '');
        if (method === 'code' && !/^\d{8,15}$/.test(number)) {
          return sendJson(res, 400, { error: 'Enter the number with its country code, digits only (8 to 15 digits).' });
        }
        if (devices === 2 && method === 'code' && !/^\d{8,15}$/.test(number2)) {
          return sendJson(res, 400, { error: 'Enter the second number with its country code, digits only (8 to 15 digits).' });
        }
        if (devices === 2 && number2 && number2 === number) {
          return sendJson(res, 400, { error: 'That is the same number twice. Use a different number for the second one.' });
        }
        if (site.jobs.size + batcher.size >= MAX_JOBS) {
          return sendJson(res, 503, { error: 'The site is busy. Wait a minute and try again.' });
        }
        if (limited(pairHits, address, PAIR_LIMIT, PAIR_WINDOW)) {
          return sendJson(res, 429, { error: 'Too many attempts from this connection. Wait a few minutes.' });
        }
        const numbers = devices === 2 ? [number, number2] : [number];
        const batch = await batcher.create({ method, numbers, devices });
        const first = batch.slots[0];
        return sendJson(res, 200, {
          job: first && first.jobId ? first.jobId : null,
          batch: batch.id,
          devices,
        });
      }

      const jobMatch = pathname.match(/^\/api\/job\/([A-Za-z0-9_-]{4,64})$/);
      if (jobMatch && (req.method === 'GET' || req.method === 'HEAD')) {
        const job = site.get(jobMatch[1]);
        if (!job) return sendJson(res, 404, {});
        return sendJson(res, 200, site.status(job));
      }

      // every number of one attempt, in order, plus the IDs once they are all linked
      const batchMatch = pathname.match(/^\/api\/batch\/([A-Za-z0-9_-]{4,64})(\/retry)?$/);
      if (batchMatch && !batchMatch[2] && (req.method === 'GET' || req.method === 'HEAD')) {
        const status = batcher.status(batchMatch[1]);
        if (!status) return sendJson(res, 404, {});
        return sendJson(res, 200, status);
      }
      if (batchMatch && batchMatch[2] && req.method === 'POST') {
        const status = await batcher.retry(batchMatch[1]);
        if (!status) return sendJson(res, 404, {});
        return sendJson(res, 200, status);
      }

      // the installable file: the bot's own index.js with the session IDs inside
      const bundleMatch = pathname.match(/^\/api\/bundle\/([A-Za-z0-9_-]{4,64})\/index\.js$/);
      if (bundleMatch && (req.method === 'GET' || req.method === 'HEAD')) {
        if (limited(sessionHits, address, SESSION_LIMIT, SESSION_WINDOW)) {
          return sendJson(res, 429, { error: 'Too many requests. Try again shortly.' });
        }
        const batch = batcher.get(bundleMatch[1]);
        const ready = batch ? batch.bundle() : null;
        if (!ready) return sendJson(res, 404, { error: 'link the number(s) first: there is no index.js for that attempt yet' });
        let body = '';
        try {
          body = renderIndex({ ids: ready.ids, creds: ready.creds });
        } catch (err) {
          log(`[pair] bundle error: ${err.message}`);
          return sendJson(res, 500, { error: 'The file could not be built. Link the number again.' });
        }
        log(`[pair] index.js downloaded (${ready.ids.length} ID${ready.ids.length === 1 ? '' : 's'})`);
        res.writeHead(200, {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Content-Disposition': `attachment; filename="${FILENAME}"`,
          'Cache-Control': 'no-store',
          'Content-Length': Buffer.byteLength(body),
        });
        if (req.method === 'HEAD') return res.end();
        return res.end(body);
      }

      const cancelMatch = pathname.match(/^\/api\/cancel\/([A-Za-z0-9_-]{4,64})$/);
      if (cancelMatch && req.method === 'POST') {
        if (!site.cancel(cancelMatch[1])) batcher.cancel(cancelMatch[1]);
        return sendJson(res, 200, { ok: true });
      }

      // the one endpoint the bot calls
      const sessionMatch = pathname.match(/^\/api\/session\/(.+)$/);
      if (sessionMatch) {
        if (limited(sessionHits, address, SESSION_LIMIT, SESSION_WINDOW)) {
          return sendJson(res, 429, { error: 'Too many requests. Try again shortly.' });
        }
        let raw = '';
        try {
          raw = decodeURIComponent(sessionMatch[1]);
        } catch (err) {
          raw = '';
        }
        // canonical() handles lowercase, missing dashes and a missing or old prefix
        const got = vault.read(raw);
        if (got.status !== 200) return sendJson(res, 404, { error: 'unknown or expired session ID' });
        log(`[pair] session downloaded (${mask(got.id)})`);
        return sendJson(res, 200, got.creds);
      }

      // ---- plugin store: public, read only
      if (pathname === '/api/store' && req.method === 'GET') {
        return sendJson(res, 200, { plugins: online.control.storeList(store) });
      }
      const pluginFile = pathname.match(/^\/store\/([a-z0-9-]{3,32})\/(index\.js|safful-plugin\.json)$/);
      if (pluginFile && req.method === 'GET') {
        const data = online.control.hidden(pluginFile[1]) ? null : store.file(pluginFile[1], pluginFile[2]);
        if (!data) return sendJson(res, 404, { error: 'not found' });
        // plain text: this is code for the bot's sandbox, never for this site's own pages
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Length': data.length });
        return res.end(data);
      }

      // ---- which bots are online
      const admin = pathname.match(/^\/api\/(bot\/ping|bot\/media|admin\/(?:login|logout|bots|do))$/);
      if (admin) {
        const route = admin[1];
        const from = req.headers['cf-connecting-ip'] || address; // the host's proxy tells who is asking
        if (route === 'admin/bots') return req.method === 'GET' ? sendJson(res, 200, await online.view(req, store)) : sendJson(res, 405, { error: 'not allowed' });
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'not allowed' });
        if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return sendJson(res, 415, { error: 'Send a JSON body.' });
        let body = null;
        try {
          body = JSON.parse((await readBody(req, 8192)) || '{}');
        } catch (err) {
          return sendJson(res, err.status || 400, { error: 'Send a JSON body.' });
        }
        if (!body || typeof body !== 'object') body = {};
        if (route === 'bot/ping') {
          if (limited(pingHits, from, PING_LIMIT, CODE_WINDOW)) return sendJson(res, 429, { error: 'too many' });
          return sendJson(res, 200, online.ping(body));
        }
        if (route === 'bot/media') {
          if (limited(mediaHits, from, MEDIA_LIMIT, CODE_WINDOW)) return sendJson(res, 429, { error: 'too many' });
          return sendJson(res, 200, await online.find(body));
        }
        const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
        const cookie = (value, age) => ({ 'Set-Cookie': `${ADMIN_COOKIE}=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}` });
        if (route === 'admin/do') return sendJson(res, 200, await online.act(req, body, store));
        if (route === 'admin/logout') return sendJson(res, 200, online.logout(req), cookie('', 0));
        if (limited(loginHits, from, LOGIN_LIMIT, CODE_WINDOW) || limited(loginHits, 'everybody', LOGIN_LIMIT_ALL, CODE_WINDOW)) return sendJson(res, 429, { error: 'Too many tries. Wait ten minutes.' });
        return sendJson(res, 200, { ok: true }, cookie(online.login(body.password), ADMIN_MS / 1000));
      }

      // ---- dashboard relay
      const relay = pathname.match(/^\/api\/(bot|dash)\/(link|sync|unlink|open|me|run|logout|status|code|verify)$/);
      if (relay) {
        const route = `${relay[1]}/${relay[2]}`;
        if (route === 'dash/me' && req.method === 'GET') {
          const me = dashboard.me(req);
          const fresh = dashboard.renew(req);
          const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
          return sendJson(res, 200, me, fresh ? { 'Set-Cookie': `${COOKIE}=${fresh}; Path=/api/dash; HttpOnly; SameSite=Strict; Max-Age=${dashboard.cookieAge}${secure}` } : undefined);
        }
        if (route === 'dash/status' && req.method === 'GET') return sendJson(res, 200, { number: dashboard.keys.on });
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'not allowed' });
        // JSON only: a form on another site cannot send it, and the cookie is SameSite=Strict on top
        if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return sendJson(res, 415, { error: 'Send a JSON body.' });
        let body = null;
        try {
          body = JSON.parse((await readBody(req, relay[1] === 'bot' ? 1024 * 1024 : 64 * 1024)) || '{}');
        } catch (err) {
          return sendJson(res, err.status || 400, { error: 'Send a JSON body.' });
        }
        if (!body || typeof body !== 'object') body = {};
        const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
        const cookie = (value, age) => ({ 'Set-Cookie': `${COOKIE}=${value}; Path=/api/dash; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}` });
        if (route === 'bot/link') return sendJson(res, 200, dashboard.link(req, body));
        if (route === 'bot/unlink') return sendJson(res, 200, dashboard.unlink(req));
        if (route === 'bot/sync') {
          const conn = { gone: false, onClose: (fn) => res.on('close', fn) };
          res.on('close', () => { conn.gone = !res.writableEnded; });
          const out = await dashboard.sync(req, body, conn);
          return out ? sendJson(res, 200, out) : undefined;
        }
        if (route === 'dash/open') return sendJson(res, 200, { ok: true }, cookie(dashboard.open(String(body.token || '')), dashboard.cookieAge));
        if (route === 'dash/code' || route === 'dash/verify') {
          // the host's proxy tells who is asking; without one it is the address of the connection
          const who = `${relay[2]} ${req.headers['cf-connecting-ip'] || address}`;
          if (limited(codeHits, who, relay[2] === 'code' ? CODE_LIMIT : CODE_LIMIT * 3, CODE_WINDOW)) return sendJson(res, 429, { error: 'Too many tries. Wait a few minutes, or use a link.' });
          if (relay[2] === 'code') return sendJson(res, 200, dashboard.code(body.number));
          return sendJson(res, 200, { ok: true }, cookie(dashboard.verify(String(body.ticket || ''), body.code), dashboard.cookieAge));
        }
        if (route === 'dash/run') return sendJson(res, 200, await dashboard.run(req, body));
        if (route === 'dash/logout') return sendJson(res, 200, dashboard.logout(req), cookie('', 0));
        return sendJson(res, 404, { error: 'not found' });
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        if (serveStatic(req, res, pathname)) return undefined;
      }

      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      if (err.shown) return sendJson(res, err.status, { error: err.message });
      log(`[pair] request error: ${err.message}`);
      if (!res.headersSent) sendJson(res, err.status || 500, { error: 'The site could not handle that. Try again.' });
      return undefined;
    }
  });

  server.on('close', () => {
    clearInterval(janitor);
    batcher.stop();
    dashboard.stop();
    site.stop();
  });
  return { server, site, vault, batcher, dashboard, store, online };
}

// exposed for the brief's acceptance check: unknown/malformed IDs are 404, not 400
function isSessionId(value) {
  return !!canonical(value);
}

if (require.main === module) {
  // PORT=0 means "any free port" to Node, which is never what someone wants here
  const wanted = Number(process.env.PORT);
  const port = Number.isInteger(wanted) && wanted > 0 ? wanted : 3000;
  const host = process.env.HOST || '0.0.0.0';
  const { server, dashboard, online } = createServer();
  server.listen(port, host, () => {
    console.log(`5AFFUL pairing site on http://localhost:${port}`);
    console.log('Pair a number, then point the bot at this address with PAIR_SITE_URL.');
  });
  const stop = () => {
    server.close(() => Promise.all([online.control.saving, online.media.saving]).then(() => process.exit(0)));
    dashboard.stop(); // lets go of the waiting bots, so they move to the new site at once
    online.control.save('stats');
    if (online.media.dirty) online.media.save();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

module.exports = { createServer, isSessionId };
