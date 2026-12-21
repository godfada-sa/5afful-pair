// The number key: proof that a bot runs on a phone number. It is what makes "sign in with my number" work.
//
// When somebody links a number here, WhatsApp itself has just proved the number. The site signs
// "this login belongs to this number" and puts that inside the login. The bot shows it back later, so
// nothing has to be stored here: after a restart the signature still proves the number.
//
// DASH_SECRET (a long random text, set on the host) makes the signatures. Without it no key is made
// and only the sign-in link works. A new secret makes every older key invalid.
'use strict';

const crypto = require('crypto');

const FIELD = 'saffulNumberKey'; // its name inside the login (creds.json); the bot reads the same name
const KEY_RE = /^v1\.(\d{6,15})\.(\d{13})\.([A-Za-z0-9_-]{43})$/;

class NumberKeys {
  constructor(secret = process.env.DASH_SECRET) {
    const text = String(secret || '').trim();
    this.secret = text.length >= 32 ? text : ''; // a short secret could be guessed
  }

  get on() {
    return !!this.secret;
  }

  sign(number, issued) {
    return crypto.createHmac('sha256', this.secret).update(`5afful-number-key|v1|${number}|${issued}`).digest();
  }

  make(number, issued = Date.now()) {
    return `v1.${number}.${issued}.${this.sign(number, issued).toString('base64url')}`;
  }

  // { number, issued }, or null when this site did not sign it
  check(key) {
    const m = this.on && typeof key === 'string' && KEY_RE.exec(key);
    if (!m) return null;
    const got = Buffer.from(m[3], 'base64url');
    const want = this.sign(m[1], m[2]);
    return got.length === want.length && crypto.timingSafeEqual(got, want) ? { number: m[1], issued: Number(m[2]) } : null;
  }

  // the login that is handed out, with the key inside
  stamp(creds) {
    const m = this.on && creds && creds.me && /^(\d{6,15})[:@]/.exec(String(creds.me.id || ''));
    return m ? { ...creds, [FIELD]: this.make(m[1]) } : creds;
  }
}

module.exports = { NumberKeys, FIELD };
