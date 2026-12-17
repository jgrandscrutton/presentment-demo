'use strict';

/**
 * Where the console listens (getServerHost) and what the start-up banner tells
 * the presenter about who can reach it (describeConsoleAccess). Used by
 * server.js and by the access guard, which asks isLoopbackHost and isWildcardHost.
 */

const net = require('node:net');
const os = require('node:os');

const { publicConsole, remoteConsoleAllowed, runningOnRender } = require('./config/console-access');

const PUBLIC_CONSOLE_WARNING = 'The merchant console (payments, refunds, captures, disputes and Reset demo) is open to anyone who can reach this site. It uses the Braintree Sandbox only. Editing the routing rules still needs the presenter passcode. Set ROUTING_DEMO_PUBLIC_CONSOLE=false to keep the console on the presenting computer.';

const REMOTE_CONSOLE_WARNING = 'ROUTING_DEMO_ALLOW_REMOTE=true: the merchant console (payments, refunds, captures and disputes) accepts requests from devices on your network that open it by IP address or by this computer\'s name. Other names are refused. Only use this on a network you trust, and remove the setting afterwards.';

function isLoopbackHost(host) {
  return ['127.0.0.1', '::1', 'localhost'].includes(host.toLowerCase());
}

function isWildcardHost(host) {
  return ['0.0.0.0', '::'].includes(host);
}

function displayHost(host) {
  // Loopback and wildcard binds are shown as localhost, which browsers treat as
  // a secure context (needed for wallets such as Google Pay over HTTP).
  if (['127.0.0.1', '0.0.0.0', '::', '::1'].includes(host)) return 'localhost';
  return net.isIP(host) === 6 ? `[${host}]` : host;
}

function getServerHost(environment = process.env) {
  const configured = environment.HOST;
  if (configured == null || String(configured).trim() === '') {
    // Render only routes traffic to a port bound on every interface.
    return runningOnRender(environment) ? '0.0.0.0' : '127.0.0.1';
  }

  const host = String(configured).trim();
  const hostname = host.endsWith('.') ? host.slice(0, -1) : host;
  const validHostname =
    hostname.length > 0 &&
    hostname.length <= 253 &&
    hostname.split('.').every(
      (label) =>
        label.length > 0 &&
        label.length <= 63 &&
        /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)
    );
  if (net.isIP(host) === 0 && !validHostname) {
    throw new TypeError('HOST must be a valid hostname or IP address');
  }
  return host;
}

function networkAddresses(interfaces = os.networkInterfaces()) {
  return Object.values(interfaces)
    .flat()
    .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
    .map((entry) => entry.address);
}

// A public console (Render, or ROUTING_DEMO_PUBLIC_CONSOLE) is named by its public
// address. Elsewhere the banner falls back to this host.
function describePublicConsole({ host, port, environment, local }) {
  const site = String(environment.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  const base = site ||
    (isLoopbackHost(host) || isWildcardHost(host) ? local : `http://${displayHost(host)}:${port}`);
  return {
    lines: [
      `Shopper storefront: ${base}/`,
      `Merchant console, open to anyone who can reach this site: ${base}/demo`,
    ],
    warnings: [PUBLIC_CONSOLE_WARNING],
  };
}

// The banner for a console that is not public: local only, shared on the
// network, or on a HOST that refuses the console from other devices.
function describeLocalAccess({ host, port, local, remote, addresses }) {
  const lines = [];
  const warnings = [];

  if (isLoopbackHost(host)) {
    lines.push(`Merchant console:       ${local}/demo/log`);
    lines.push(`Shopper storefront:    ${local}/`);
  } else if (isWildcardHost(host)) {
    const storefront = addresses.length > 0
      ? addresses.map((address) => `http://${address}:${port}/`).join(', ')
      : `http://<this computer's network address>:${port}/`;
    lines.push(`Shopper storefront, on this computer: ${local}/`);
    lines.push(`Shopper storefront, for other devices: ${storefront}`);
    lines.push(remote
      ? `Merchant console: ${local}/demo, and the same address on your network`
      : `Merchant console, on this computer only: ${local}/demo`);
  } else if (remote) {
    lines.push(`Shopper storefront: http://${displayHost(host)}:${port}/`);
    lines.push(`Merchant console: http://${displayHost(host)}:${port}/demo`);
  } else {
    lines.push(`Shopper storefront: http://${displayHost(host)}:${port}/`);
    warnings.push(
      `HOST is set to ${host}, so the merchant console cannot be reached from any device, this one included. Set HOST=0.0.0.0 to share the storefront on your network, then open the console at ${local}/demo on this computer.`
    );
  }
  return { lines, warnings };
}

/**
 * Start-up banner: which URLs work for whom, given HOST, ROUTING_DEMO_ALLOW_REMOTE
 * and a public console. It never promises a link the guard will refuse.
 */
function describeConsoleAccess({
  host,
  port,
  environment = process.env,
  addresses = networkAddresses(),
} = {}) {
  const local = `http://localhost:${port}`;
  const remote = remoteConsoleAllowed(environment);

  if (publicConsole(environment)) {
    return describePublicConsole({ host, port, environment, local });
  }

  const access = describeLocalAccess({ host, port, local, remote, addresses });
  if (remote) access.warnings.push(REMOTE_CONSOLE_WARNING);
  return access;
}

module.exports = {
  describeConsoleAccess,
  getServerHost,
  isLoopbackHost,
  isWildcardHost,
};
