'use strict';

/**
 * Presenter sign-in for the routing rules editor: the passcode check, the signed
 * and sealed session cookie, the CSRF token and the login lockout. Used by
 * routes/routing-rules.js. Cookie names, paths and flags are read by browsers and
 * must not change.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_LOCK_MS = 60_000;
const COOKIE_NAME = 'merchant-demo.presenter';
const COOKIE_PATH = '/demo/routes';
const COOKIE_LABEL = 'merchant-demo-route-editor-session-v1';
const COOKIE_VERSION = 1;
const COOKIE_SECRET_FILE = 'presenter-cookie.secret';
const SIGNED_IN_MAX_AGE_MS = 8 * 60 * 60_000;
const PRE_LOGIN_MAX_AGE_MS = 30 * 60_000;
const MAX_COOKIE_LENGTH = 2048;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

function configuredPasscode(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function constantTimeEqual(left, right) {
  const leftDigest = crypto.createHash('sha256').update(String(left)).digest();
  const rightDigest = crypto.createHash('sha256').update(String(right)).digest();
  return crypto.timingSafeEqual(leftDigest, rightDigest);
}

function newCsrfToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function validCsrf(expected, submitted) {
  return (
    typeof expected === 'string' &&
    typeof submitted === 'string' &&
    constantTimeEqual(expected, submitted)
  );
}

// Signing key: HMAC-SHA256 keyed with the passcode and a random per-install
// secret (see loadOrCreateCookieSecret), over a fixed label. The passcode alone
// is never the key, so a pre-login cookie cannot be checked against passcode
// guesses offline. Changing the passcode invalidates every session. The optional
// sessionSecret override is for tests.
function deriveSigningKey(passcode, override) {
  const keyMaterial = override ? `${passcode ?? ''}\n${override}` : (passcode ?? '');
  return crypto.createHmac('sha256', keyMaterial).update(COOKIE_LABEL).digest();
}

// A random per-install secret kept in the console's data folder: created with
// mode 0600 on first use, the same on every restart, and never sent to a browser.
function loadOrCreateCookieSecret(file) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const stored = fs.readFileSync(file, 'utf8').trim();
      if (!/^[A-Za-z0-9_-]{43,}$/.test(stored)) {
        throw new Error('The presenter cookie secret file is malformed.');
      }
      return Buffer.from(stored, 'base64url');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const secret = crypto.randomBytes(32);
    try {
      fs.writeFileSync(file, `${secret.toString('base64url')}\n`, { mode: 0o600, flag: 'wx' });
      return secret;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('The presenter cookie secret could not be created.');
}

// Built on first use, so requiring this module never touches the disk. Without a
// passcode nobody can sign in, so a per-process random secret is enough. If the
// file cannot be read or written, the console keeps working with a per-process
// secret (sessions then end on restart) and says so once.
function createSigningKeyProvider({ passcode, sessionSecret, cookieSecretFile, warn }) {
  let key = null;
  return function signingKey() {
    if (key) return key;
    if (sessionSecret) {
      key = deriveSigningKey(passcode, sessionSecret);
    } else if (!passcode) {
      key = deriveSigningKey(passcode, crypto.randomBytes(32).toString('base64url'));
    } else {
      try {
        key = deriveSigningKey(passcode, loadOrCreateCookieSecret(cookieSecretFile).toString('base64url'));
      } catch (error) {
        warn(`Presenter sessions will not survive a restart: ${error.message}`);
        key = deriveSigningKey(passcode, crypto.randomBytes(32).toString('base64url'));
      }
    }
    return key;
  };
}

function signPayload(signingKey, encoded) {
  return crypto.createHmac('sha256', signingKey).update(encoded).digest();
}

function sealPresenterState(signingKey, payload) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.${signPayload(signingKey, encoded).toString('base64url')}`;
}

// Returns the verified payload, or null for anything missing, malformed,
// forged, expired or of the wrong version. It never throws.
function openPresenterState(signingKey, raw, at) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_COOKIE_LENGTH) {
    return null;
  }
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!BASE64URL_PATTERN.test(encoded) || !BASE64URL_PATTERN.test(signature)) return null;

  const expected = signPayload(signingKey, encoded);
  const received = Buffer.from(signature, 'base64url');
  // Reject non-canonical encodings so each signature has exactly one spelling.
  if (received.toString('base64url') !== signature) return null;
  if (expected.length !== received.length) return null;
  if (!crypto.timingSafeEqual(expected, received)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (payload.v !== COOKIE_VERSION || typeof payload.auth !== 'boolean') return null;
  if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return null;
  if (payload.exp <= at) return null;
  // Signed-in sessions renew on use, so the sign-in time bounds them absolutely.
  if (payload.auth === true && at - payload.iat > SIGNED_IN_MAX_AGE_MS) return null;
  if (
    typeof payload.csrf !== 'string' ||
    payload.csrf.length < 32 ||
    !BASE64URL_PATTERN.test(payload.csrf)
  ) {
    return null;
  }
  return {
    v: COOKIE_VERSION,
    auth: payload.auth,
    iat: payload.iat,
    exp: payload.exp,
    csrf: payload.csrf,
  };
}

function cookieValue(header) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index !== -1 && part.slice(0, index).trim() === COOKIE_NAME) {
      return part.slice(index + 1).trim();
    }
  }
  return null;
}

function cookieAttributes(value, { maxAgeSeconds, secure }) {
  const attributes = [
    `${COOKIE_NAME}=${value}`,
    `Max-Age=${maxAgeSeconds}`,
    `Path=${COOKIE_PATH}`,
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}

module.exports = {
  COOKIE_SECRET_FILE,
  COOKIE_VERSION,
  LOGIN_ATTEMPT_LIMIT,
  LOGIN_LOCK_MS,
  PRE_LOGIN_MAX_AGE_MS,
  SIGNED_IN_MAX_AGE_MS,
  configuredPasscode,
  constantTimeEqual,
  cookieAttributes,
  cookieValue,
  createSigningKeyProvider,
  newCsrfToken,
  openPresenterState,
  sealPresenterState,
  validCsrf,
};
