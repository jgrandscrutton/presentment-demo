'use strict';

/**
 * Who may use the merchant console, and the guards that enforce it. The console
 * has no user accounts, so by default only the presenting computer may use it
 * (requireLocalConsole). Every console request also gets the frame headers
 * (setFrameHeaders), and state-changing requests must come from the console's own
 * pages (requireSameOriginWrites). Used by app.js and, through the console entry
 * module, by storefront/routes/storefront-payment.js.
 */

const net = require('node:net');
const os = require('node:os');

const { publicConsole, remoteConsoleAllowed } = require('./config/console-access');
const { isLoopbackHost, isWildcardHost } = require('./host');
const { isApiRequest, renderConsolePage, wantsConsolePage } = require('./responses');

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
// Headers added by tunnels and reverse proxies (ngrok, cloudflared, nginx...).
const FORWARDING_HEADERS = [
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-real-ip',
  'cf-connecting-ip',
  'true-client-ip',
];

function requestHostname(req) {
  const host = String(req.headers.host || '').trim().toLowerCase();
  if (host.startsWith('[')) return host.slice(1, host.indexOf(']'));
  return host.split(':')[0];
}

/**
 * True when the request was made on this computer: loopback socket, loopback
 * Host header (which also defeats DNS rebinding) and no proxy/tunnel headers.
 * A tunnel to the storefront (for example for Apple Pay over HTTPS) does not
 * expose the console's payment, refund or dispute controls when it adds a
 * forwarding header. A tunnel that adds none is covered by the limit below.
 *
 * Limit: this trusts what the client and any relay send. A relay that adds none
 * of the forwarding headers and keeps a loopback Host (a raw TCP tunnel, ssh -R,
 * or a proxy using its default Host) looks exactly like this computer, so it
 * cannot be detected here. Only expose the storefront port through a tunnel that
 * adds X-Forwarded-For or keeps its public Host name, and never tunnel the
 * console's port itself.
 */
function isLocalRequest(req) {
  if (FORWARDING_HEADERS.some((name) => req.headers[name] !== undefined)) return false;
  if (!LOOPBACK_HOSTNAMES.has(requestHostname(req))) return false;
  return LOOPBACK_ADDRESSES.has(req.socket?.remoteAddress);
}

function normaliseName(value) {
  return String(value || '').trim().toLowerCase().replace(/\.$/, '');
}

/**
 * With ROUTING_DEMO_ALLOW_REMOTE=true the console answers devices on the
 * network, but only for Host values that are IP literals or names this
 * computer answers to: localhost, HOST (when it is a name), this computer's
 * name and its .local name. A DNS-rebinding page needs a name it controls, so
 * any other name is refused.
 */
function hostAllowedForRemote(req, environment) {
  const hostname = normaliseName(requestHostname(req));
  if (hostname === '') return false;
  if (net.isIP(hostname) !== 0) return true;
  const machine = normaliseName(os.hostname());
  const allowed = new Set(['localhost', normaliseName(environment.HOST)]);
  if (machine !== '') {
    allowed.add(machine);
    allowed.add(`${machine}.local`);
  }
  return allowed.has(hostname);
}

// The one decision the guard, the storefront header and the start-up banner share.
// A public console answers everyone, by any host name and through any proxy:
// the site is meant to be reachable, so there is nothing to rebind to.
function consoleReachable(req, environment = process.env) {
  if (publicConsole(environment)) return true;
  if (remoteConsoleAllowed(environment)) return hostAllowedForRemote(req, environment);
  return isLocalRequest(req);
}

// HOST set to one specific address means the console never listens on
// localhost, so the default instruction would send the reader to a dead address.
const LOCAL_ONLY_MESSAGES = Object.freeze({
  default: 'The merchant console only runs on the presenting computer. Open it at http://localhost on that machine.',
  singleHost: 'The merchant console only runs on the presenting computer. Because HOST is set to a single address, restart the demo with HOST=0.0.0.0, then open http://localhost on that computer.',
});
const LOCAL_ONLY_COPY = Object.freeze({
  default: Object.freeze({
    heading: 'The merchant console runs on the presenting computer.',
    message: 'Open it there. The storefront is still available here.',
  }),
  singleHost: Object.freeze({
    heading: 'The merchant console runs on the presenting computer.',
    message: 'The console only opens on the presenting computer. Open it there. The storefront is still available here.',
  }),
});

function localOnlyRefusal(environment = process.env) {
  const host = String(environment.HOST || '').trim();
  const singleHost = host !== '' && !isLoopbackHost(host) && !isWildcardHost(host);
  const variant = singleHost ? 'singleHost' : 'default';
  return { message: LOCAL_ONLY_MESSAGES[variant], copy: LOCAL_ONLY_COPY[variant] };
}

const CROSS_SITE_MESSAGE =
  'The merchant console only accepts actions started from its own pages. Go back to the console and try again.';
const CROSS_SITE_COPY = Object.freeze({
  heading: 'This action came from another website.',
  message: 'For safety, the merchant console only accepts actions started from its own pages. Use the browser Back button and try again.',
});

// A refusal is JSON for API clients, the branded forbidden page for browsers and
// plain text for everything else. Forbidden pages carry no console navigation:
// a remote viewer would only hit another 403 from those links.
function refuse(req, res, { code, message, copy }) {
  if (isApiRequest(req)) {
    return res.status(403).json({ success: false, error: { code, message } });
  }
  if (wantsConsolePage(req)) {
    return renderConsolePage(res, 403, 'forbidden', {
      title: copy.heading,
      heading: copy.heading,
      message: copy.message,
    });
  }
  return res.status(403).type('text/plain').send(message);
}

function requireLocalConsole({ environment = process.env } = {}) {
  return function requireLocalConsoleRequest(req, res, next) {
    if (consoleReachable(req, environment)) return next();
    const refusal = localOnlyRefusal(environment);
    return refuse(req, res, { code: 'CONSOLE_LOCAL_ONLY', ...refusal });
  };
}

// Clickjacking: a cross-site page must not be able to frame a console page and
// place a click (for example Activity's refund or void) over a decoy. Applied to
// every console response, refusals included. Route-level CSP headers replace
// this value wholesale and also carry frame-ancestors 'none', so they agree.
function setFrameHeaders(req, res, next) {
  res.set({
    'Content-Security-Policy': "frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
  });
  next();
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostOfUrl(value) {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Cross-site protection for the console's state-changing requests. The console
 * has no user accounts, so a web page open in the presenter's browser could
 * otherwise post to it over loopback. Browsers that send Sec-Fetch-Site are
 * trusted on it: 'cross-site' is refused, and 'same-origin' or 'none' is allowed
 * whatever Origin says. Otherwise the Origin
 * (or Referer, if no Origin was sent) must name the host the request was
 * addressed to. Clients that send neither header (node, tests) are unaffected.
 */
function isCrossSiteWrite(req) {
  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site') return true;
  if (site === 'same-origin' || site === 'none') return false;
  const addressed = String(req.headers.host || '').trim().toLowerCase();
  if (req.headers.origin !== undefined) return hostOfUrl(req.headers.origin) !== addressed;
  if (req.headers.referer !== undefined) return hostOfUrl(req.headers.referer) !== addressed;
  return false;
}

function requireSameOriginWrites(req, res, next) {
  if (SAFE_METHODS.has(req.method) || !isCrossSiteWrite(req)) return next();
  return refuse(req, res, {
    code: 'CONSOLE_CROSS_SITE_REQUEST',
    message: CROSS_SITE_MESSAGE,
    copy: CROSS_SITE_COPY,
  });
}

module.exports = {
  consoleReachable,
  isLocalRequest,
  requireLocalConsole,
  requireSameOriginWrites,
  setFrameHeaders,
};
