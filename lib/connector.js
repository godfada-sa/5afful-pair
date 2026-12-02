// The real WhatsApp side of a pairing attempt: it opens a WhatsApp Web socket,
// shows a pairing code or a QR code, and hands the finished login back to the site.
'use strict';

const fs = require('fs');
const path = require('path');
const dns = require('dns');
const https = require('https');
const pino = require('pino');
const QRCode = require('qrcode');
const { installRefreshFix } = require('./refreshfix');

// web.whatsapp.com publishes both an IPv4 and an IPv6 address. A container host with
// no IPv6 route (most free datacenter plans) gets an instant EHOSTUNREACH on the IPv6
// one, which looks exactly like "WhatsApp refused the link". Try IPv4 first.
try {
  dns.setDefaultResultOrder('ipv4first');
} catch (err) {
  // older Node: the default order is already usable
}

// Baileys ships as an ES module. Newer Node can require() it; on Node 20 it has
// to be imported, so load it lazily instead of at the top of the file.
let baileysLib = null;
async function loadBaileys() {
  if (baileysLib) return baileysLib;
  try {
    baileysLib = require('@whiskeysockets/baileys');
  } catch (err) {
    baileysLib = await import('@whiskeysockets/baileys');
  }
  return baileysLib;
}

const logger = pino({ level: 'silent' });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function timeout(promise, ms, message) {
  return Promise.race([
    promise,
    new Promise((resolve, reject) => setTimeout(() => reject(new Error(message || 'timed out')), ms)),
  ]);
}

// The proxy, if the host has one. Used for the version lookup as well as the socket:
// a host whose address WhatsApp ignores usually cannot fetch sw.js either, and a
// proxy that only covers the socket still leaves the version guess stale.
function proxyAgent() {
  const url = process.env.PAIR_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy || '';
  if (!url) return null;
  try {
    const { HttpsProxyAgent } = require('https-proxy-agent');
    return new HttpsProxyAgent(url);
  } catch (err) {
    return null;
  }
}

function fetchText(url, { headers = {}, agent = null, ms = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, agent }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => resolve(body));
    });
    req.setTimeout(ms, () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

// WhatsApp's own service worker names the Web build it is currently serving. That
// number is the version a socket has to announce; WhatsApp rolls it every few minutes,
// so any constant in this file is stale by the time a host deploys it.
const WA_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function swRevision() {
  const body = await fetchText('https://web.whatsapp.com/sw.js', {
    headers: { 'sec-fetch-site': 'none', 'user-agent': WA_UA },
    agent: proxyAgent(),
  });
  const found = body.match(/client_revision\\?"?\s*[:=]\s*(\d+)/);
  if (!found) throw new Error('client_revision not in sw.js');
  return { version: [2, 3000, Number(found[1])], isLatest: true };
}

// WhatsApp closes a socket whose client version it does not accept with
// <failure reason="405">, which Baileys reports as code 405 "Connection Failure".
// That is a version problem, not a network one, and it is the reason a host can pass
// every reachability check and still fail to link.
//
// Where the number comes from: https://web.whatsapp.com/sw.js carries
// `client_revision`, and the connection version is [2, 3000, that revision]:
//   node -e "fetch('https://web.whatsapp.com/sw.js',{headers:{'user-agent':'Mozilla/5.0 ... Chrome/131'}}).then(r=>r.text()).then(t=>console.log((t.match(/\\?\"client_revision\\?\":\s*(\d+)/)||[])[1]))"
// The library's own bundled revision (1043857760 in 7.0.0-rc14) is far behind and gets
// refused, so it is only a last resort. Refresh FLOOR from that command when WhatsApp
// moves, or set PAIR_WA_VERSION=2,3000,<revision> in the host's environment.
const FLOOR_VERSION = [2, 3000, 1056930458];

let versionCache = null; // { version, source, notes }

function parseVersion(text) {
  const parts = String(text || '').split(/[.,\s]+/).filter(Boolean).map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n <= 0)) return null;
  return parts;
}

// Ask every source in turn, most authoritative first, and say which one answered.
async function resolveVersion(force = false) {
  if (versionCache && !force) return versionCache;

  const notes = [];
  const lib = await loadBaileys();

  const pinned = parseVersion(process.env.PAIR_WA_VERSION);
  if (pinned) {
    versionCache = { version: pinned, source: 'PAIR_WA_VERSION', notes };
    return versionCache;
  }

  const trySource = async (name, fn) => {
    if (typeof fn !== 'function') {
      notes.push(`${name}: not in this library`);
      return null;
    }
    try {
      const found = await timeout(fn(), 8000, `${name} timed out`);
      // every one of these helpers falls back to the library's own stale number on
      // failure and reports isLatest:false, so an "answer" is not the same as a good one
      const latest = found && (found.isLatest === undefined ? true : found.isLatest);
      if (latest && Array.isArray(found.version) && found.version.length === 3) {
        return found.version;
      }
      notes.push(`${name}: ${((found && found.error) && (found.error.message || found.error.statusCode)) || 'no current version'}`);
    } catch (err) {
      notes.push(`${name}: ${err.message}`);
    }
    return null;
  };

  const fromWa = await trySource('sw.js', swRevision);
  if (fromWa) {
    versionCache = { version: fromWa, source: 'sw.js', notes };
    return versionCache;
  }
  const fromWaHelper = await trySource('library sw.js helper', lib.fetchLatestWaWebVersion);
  if (fromWaHelper) {
    versionCache = { version: fromWaHelper, source: 'library', notes };
    return versionCache;
  }
  const fromLib = await trySource('github', lib.fetchLatestBaileysVersion);
  if (fromLib) {
    versionCache = { version: fromLib, source: 'github', notes };
    return versionCache;
  }

  notes.push('using the built-in floor version');
  versionCache = { version: FLOOR_VERSION, source: 'floor', notes };
  return versionCache;
}

async function whatsappVersion() {
  const found = await resolveVersion(true);
  return { version: found.version, source: found.source, notes: found.notes };
}

function qrImage(raw) {
  return QRCode.toDataURL(String(raw), {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 320,
    color: { dark: '#0b1220', light: '#ffffff' },
  });
}

function readCreds(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'creds.json'), 'utf8'));
  } catch (err) {
    return null;
  }
}

async function whatsappConnector(job, h) {
  const {
    makeWASocket,
    useMultiFileAuthState,
    Browsers,
    DisconnectReason,
  } = await loadBaileys();

  let sock = null;
  let cancelled = false;
  let closing = false;
  let completing = false;
  let attempts = 0;
  let qrLatest = null;
  let pairingAsked = false;
  let iqError = null;
  let fix = null;

  // A socket that closes before it ever shows a code/QR is almost always a refused
  // handshake. Two things cause it: the client version WhatsApp expects, and the network
  // the host sits behind. 405 is the version one, and it gets its own single retry with a
  // freshly looked-up version before the attempt is treated as a dead host.
  let forceVersion = false;
  let versionRetried = false;
  let usedVersion = null;
  let lastClose = null; // { code, text } of the last close, so the final message can say why

  const cleanupDir = () => {
    if (!job.dir) return;
    try {
      fs.rmSync(job.dir, { recursive: true, force: true });
    } catch (err) {
      // the file may still be open for a moment; Windows releases it by itself
    }
  };

  const dropSock = () => {
    const current = sock;
    sock = null;
    if (!current) return;
    try {
      current.ev.removeAllListeners();
    } catch (err) {
      // already gone
    }
    try {
      current.end(undefined);
    } catch (err) {
      // already closed
    }
  };

  const showQr = async (raw) => {
    if (!raw || cancelled) return;
    const dataUrl = await qrImage(fix ? fix.fixQr(raw) : raw);
    h.onQr(dataUrl);
  };

  async function askCode(rawQr) {
    pairingAsked = true;
    const asked = Date.now();
    try {
      const raw = await sock.requestPairingCode(job.number);
      await delay(2500); // WhatsApp's refusal/answer arrives just after the code is made
      if (cancelled) return;
      if (iqError && iqError.at >= asked - 500) {
        h.onNote(
          `WhatsApp refused the pairing code${iqError.text ? ` (${iqError.text})` : ''}. Scan this QR code instead.`
        );
        job.method = 'qr';
        await showQr(rawQr);
        return;
      }
      h.onCode(raw && String(raw).match(/.{1,4}/g) ? String(raw).match(/.{1,4}/g).join('-') : raw);
    } catch (err) {
      if (cancelled) return;
      h.onNote(`WhatsApp could not make a pairing code (${err.message}). Scan this QR code instead.`);
      job.method = 'qr';
      await showQr(rawQr);
    }
  }

  async function complete() {
    if (completing || cancelled) return;
    completing = true;
    closing = true;
    h.onLinking();

    let creds = readCreds(job.dir);
    for (let i = 0; i < 6 && !(creds && creds.me && creds.me.id); i += 1) {
      await delay(600);
      creds = readCreds(job.dir);
    }
    if (!(creds && creds.me && creds.me.id)) {
      h.onError('WhatsApp linked, but its login could not be read. Please try again.');
      dropSock();
      cleanupDir();
      return;
    }

    creds.registered = true;
    const sessionId = h.onLinked(creds);

    // a copy in the person's own WhatsApp chat, so the ID is not lost
    const ttlMinutes = (() => {
      const n = Number(process.env.SESSION_TTL_MINUTES);
      return Number.isFinite(n) && n >= 1 && n <= 120 ? Math.round(n) : 5;
    })();
    try {
      await timeout(
        sock.sendMessage(creds.me.id, {
          text:
            `Your 5AFFUL session ID\n\nSESSION_ID=${sessionId}\n\n` +
            `It works once and expires in ${ttlMinutes} minutes. Paste it after SESSION_ID= in ` +
            'session_id.txt in the bot folder, save the file and restart the bot.',
        }),
        8000,
        'sending the copy timed out'
      );
      h.onDm(true);
    } catch (err) {
      h.onDm(false);
    }

    dropSock();
    setTimeout(cleanupDir, 1500);
  }

  // the code and the sentence WhatsApp sent with the close, if it sent one
  const closeInfo = (lastDisconnect) => {
    const err = lastDisconnect && lastDisconnect.error;
    const out = (err && err.output) || {};
    const payload = out.payload || {};
    const code = typeof out.statusCode === 'number' ? out.statusCode : undefined;
    const text = payload.message || payload.error || (err && err.message) || '';
    return { code, text: String(text || '').slice(0, 160) };
  };

  async function onUpdate(update) {
    if (cancelled) return;
    const { connection, lastDisconnect, qr } = update || {};

    if (qr) {
      qrLatest = qr;
      if (job.method === 'qr') {
        await showQr(qr);
      } else if (!pairingAsked) {
        await askCode(qr);
      }
    }

    if (connection === 'open') {
      await complete();
      return;
    }

    if (connection === 'close') {
      if (closing || cancelled) return;
      const info = closeInfo(lastDisconnect);
      lastClose = info;
      const statusCode = info.code;
      const reason = statusCode || info.text ? ` (code ${statusCode || '?'}${info.text ? `: ${info.text}` : ''})` : '';
      if (statusCode === DisconnectReason.loggedOut || statusCode === DisconnectReason.forbidden) {
        h.onError(`WhatsApp refused this attempt${reason}. Press Try again.`);
        cleanupDir();
        return;
      }

      // 405 is WhatsApp rejecting the client version, not the network. A host can pass
      // every reachability check and still land here when the version number it announces
      // is stale. Re-resolve once; if the fresh number is refused too, no amount of
      // retrying will help and the message has to say so.
      if (statusCode === 405) {
        if (!versionRetried) {
          versionRetried = true;
          forceVersion = true;
          dropSock();
          setTimeout(() => {
            if (cancelled) return;
            open().catch((err) => h.onError(err.message || 'Could not reach WhatsApp.'));
          }, 800);
          return;
        }
        const version = usedVersion ? ` (version ${usedVersion.join('.')})` : '';
        h.onError(
          `WhatsApp rejected this client${version}${reason}. ` +
            'That is the WhatsApp Web build number, not the network. Update the pairing site, ' +
            'or set PAIR_WA_VERSION=2,3000,<client_revision> on the host and link again.'
        );
        cleanupDir();
        return;
      }

      if (attempts >= 3) {
        // say what actually happened: "check the internet" was hiding the real reason
        const version = usedVersion ? ` Client version ${usedVersion.join('.')}.` : '';
        h.onError(
          `Could not stay connected to WhatsApp${reason}.${version} ` +
            'If this keeps repeating, the host is not being accepted by WhatsApp: run the pairing site on your own computer or a VPS, or set PAIR_PROXY, then link again.'
        );
        cleanupDir();
        return;
      }
      attempts += 1;
      dropSock();
      setTimeout(() => {
        if (cancelled) return;
        open().catch((err) => h.onError(err.message || 'Could not reach WhatsApp.'));
      }, 1200 * attempts);
    }
  }

  async function open() {
    const { state, saveCreds } = await useMultiFileAuthState(job.dir);

    // A host whose address WhatsApp will not talk to (many datacenters) can still link
    // through a proxy: set PAIR_PROXY (or HTTPS_PROXY) to http://user:pass@host:port.
    let proxyOpt = {};
    const agent = proxyAgent();
    if (agent) proxyOpt = { agent, fetchAgent: agent };

    // An outdated WhatsApp Web version makes WhatsApp refuse the link with 405, and the
    // library's bundled number is always behind. Resolve it fresh on the first try and
    // again after a 405, and keep the number around so the failure text can name it.
    let versionOpt = {};
    try {
      const found = await resolveVersion(forceVersion);
      forceVersion = false;
      if (found && Array.isArray(found.version) && found.version.length) {
        versionOpt = { version: found.version };
        usedVersion = found.version;
      }
    } catch (err) {
      // the built-in version still works most of the time
    }
    if (cancelled) return;

    sock = makeWASocket({
      auth: { creds: state.creds, keys: state.keys },
      logger,
      ...versionOpt,
      ...proxyOpt,
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
    });

    fix = installRefreshFix(sock);
    fix.onRefresh((qr) => {
      if (!cancelled && job.method === 'qr') showQr(qr).catch(() => {});
    });

    sock.ev.on('creds.update', () => {
      Promise.resolve(saveCreds()).catch(() => {});
    });

    // WhatsApp answers a pairing-code request with an iq error when it refuses it
    if (sock.ws && typeof sock.ws.on === 'function') {
      sock.ws.on('CB:iq,type:error', (node) => {
        const err = Array.isArray(node && node.content) ? node.content.find((c) => c && c.tag === 'error') : null;
        iqError = { at: Date.now(), code: err && err.attrs && err.attrs.code, text: err && err.attrs && err.attrs.text };
      });
    }

    sock.ev.on('connection.update', (update) => {
      onUpdate(update).catch((err) => h.onError(err.message || 'WhatsApp connection problem.'));
    });
  }

  await open();

  return {
    cancel() {
      cancelled = true;
      closing = true;
      dropSock();
      setTimeout(cleanupDir, 800);
    },
  };
}

module.exports = { whatsappConnector, whatsappVersion, qrImage, readCreds, loadBaileys };
