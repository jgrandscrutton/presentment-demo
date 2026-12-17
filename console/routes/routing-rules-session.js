'use strict';

/**
 * The presenter's session for the routing rules page: the signed cookie that every
 * request carries, the passcode sign-in with its failed-attempt lock, and sign-out.
 * Used by routing-rules.js. The cookie primitives come from presenter-session.js.
 */

const { consoleServedBeyondThisComputer } = require('../config/console-access');
const { problemView } = require('../presentation/route-mapping');
const {
  COOKIE_VERSION,
  LOGIN_ATTEMPT_LIMIT,
  LOGIN_LOCK_MS,
  PRE_LOGIN_MAX_AGE_MS,
  SIGNED_IN_MAX_AGE_MS,
  constantTimeEqual,
  cookieAttributes,
  cookieValue,
  newCsrfToken,
  openPresenterState,
  sealPresenterState,
} = require('./presenter-session');

function createPresenterSession({ passcode, signingKey, environment, now, pages }) {
  // Router-level throttle state, so clearing cookies cannot reset it.
  const throttle = { failedAttempts: 0, lockedUntil: 0 };

  // Secure follows the connection. A request that reaches the console through
  // an HTTPS proxy arrives over plain HTTP on the socket, so X-Forwarded-Proto
  // counts too, but only when the console is opened beyond this computer
  // (otherwise the local-only guard refuses forwarded requests before they get here).
  function cookieSecure(req) {
    if (req.secure === true) return true;
    const forwarded = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    return consoleServedBeyondThisComputer(environment) && forwarded === 'https';
  }

  function writeCookie(req, res, { auth, iat, csrf }, maxAgeMs) {
    const at = now();
    const value = sealPresenterState(signingKey(), {
      v: COOKIE_VERSION,
      auth,
      iat,
      exp: at + maxAgeMs,
      csrf,
    });
    res.setHeader('Set-Cookie', cookieAttributes(value, {
      maxAgeSeconds: Math.round(maxAgeMs / 1000),
      secure: cookieSecure(req),
    }));
  }

  // Every request gets a verified presenter state. Signed-in requests renew
  // the cookie, but the sign-in time still caps the session at 8 hours;
  // everything else receives a pre-login cookie that carries only the CSRF
  // token, so the login form is protected too.
  function attachPresenterState(req, res, next) {
    const current = passcode
      ? openPresenterState(signingKey(), cookieValue(req.headers.cookie), now())
      : null;
    if (current?.auth === true) {
      req.presenter = { authenticated: true, csrf: current.csrf };
      writeCookie(req, res, { auth: true, iat: current.iat, csrf: current.csrf }, SIGNED_IN_MAX_AGE_MS);
    } else {
      const csrf = current?.csrf ?? newCsrfToken();
      req.presenter = { authenticated: false, csrf };
      writeCookie(req, res, { auth: false, iat: now(), csrf }, PRE_LOGIN_MAX_AGE_MS);
    }
    return next();
  }

  function renderLogin(req, res, status, problemCode) {
    return res.status(status).render('routing-rules', pages.loginModel(req, {
      problem: problemView(problemCode),
    }));
  }

  function recordFailedAttempt() {
    throttle.failedAttempts += 1;
    if (throttle.failedAttempts >= LOGIN_ATTEMPT_LIMIT) {
      throttle.lockedUntil = now() + LOGIN_LOCK_MS;
      throttle.failedAttempts = 0;
    }
  }

  async function signIn(req, res, next) {
    try {
      if (!passcode) return renderLogin(req, res, 503, 'PASSCODE_NOT_CONFIGURED');
      if (throttle.lockedUntil > now()) return renderLogin(req, res, 429, 'LOGIN_TEMPORARILY_LOCKED');

      const submitted = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      if (!constantTimeEqual(passcode, submitted)) {
        recordFailedAttempt();
        return renderLogin(req, res, 401, 'LOGIN_FAILED');
      }

      throttle.failedAttempts = 0;
      throttle.lockedUntil = 0;
      const csrf = newCsrfToken();
      writeCookie(req, res, { auth: true, iat: now(), csrf }, SIGNED_IN_MAX_AGE_MS);
      req.presenter = { authenticated: true, csrf };
      return res.redirect(303, '/demo/routes');
    } catch (error) {
      return next(error);
    }
  }

  function signOut(req, res) {
    res.setHeader('Set-Cookie', cookieAttributes('', {
      maxAgeSeconds: 0,
      secure: cookieSecure(req),
    }));
    return res.redirect(303, '/demo/routes');
  }

  return { attachPresenterState, signIn, signOut };
}

module.exports = { createPresenterSession };
