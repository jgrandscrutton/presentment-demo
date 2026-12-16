'use strict';

/**
 * Merchant console (multi-account routing demo) as a self-contained module.
 *
 * Host contract (see routing-demo/README.md):
 *   - mount `createRoutingDemoApp()` with `app.use()` before the host's body
 *     parsers, session middleware and `/api` router, so console requests are
 *     parsed, answered and error-handled entirely inside the console;
 *   - load the environment before requiring this module;
 *   - call `startRoutingDemo()` once at start-up (it never throws) and bind to
 *     `getServerHost()` (loopback unless HOST is set; every interface on Render).
 *
 * The console's presenter controls have no user accounts, so by default console
 * pages and APIs answer only requests made on this computer (see
 * requireLocalConsole). ROUTING_DEMO_PUBLIC_CONSOLE, on by default on Render,
 * opens them to anyone who can reach the site (see config/console-access.js).
 */

const express = require('express');
const {
  publicConsole,
  remoteConsoleAllowed,
  runningOnRender,
} = require('./config/console-access');
const fs = require('node:fs/promises');
const { constants: fsConstants } = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const {
  assertSandboxConfiguration,
  createGateway,
  getConfiguredMerchantId,
} = require('./lib/braintree/gateway');
const { readMerchantId } = require('./env');
const { CatalogUnavailableError } = require('./lib/catalog/errors');
const {
  emptyCatalogState,
  getRuntimeCatalogService,
  setRuntimeCatalogService,
} = require('./lib/catalog/runtime');
const { createCatalogService } = require('./lib/catalog/service');
const { createWebhookRouter } = require('./routes/demo-webhooks');
const {
  DATA_DIRECTORY,
  EVENTS_FILE,
  LEGACY_POLICIES_DIRECTORY,
  POLICIES_DIRECTORY,
  PROJECT_ROOT,
} = require('./paths');
const { createViewEngine } = require('./view-engine');

const VIEWS_DIRECTORY = path.join(__dirname, 'views');
const PUBLIC_DIRECTORY = path.join(__dirname, 'public');

function buildHealthStatus(catalogService = getRuntimeCatalogService()) {
  const state = catalogService.getState();
  const accounts = state.status === 'ok' && Array.isArray(state.accounts)
    ? state.accounts
    : [];

  return {
    status: 'up',
    environment: 'sandbox',
    checks: {
      server: 'up',
      merchantAccountDiscovery: state.status,
      braintreeConnectivity: 'not_checked',
    },
    gatewayMerchantId: state.gatewayMerchantId || null,
    discoveredAt: state.discoveredAt || null,
    configuredMerchantAccounts: accounts.length,
    activeMerchantAccounts: accounts.filter((account) => account.status === 'active').length,
    currencies: [...new Set(accounts.map((account) => account.currency))].sort(),
  };
}

function isApiRequest(req) {
  return req.originalUrl === '/api' || req.originalUrl.startsWith('/api/');
}

// Plain-English copy for branded console error pages (HTML only). The JSON
// API bodies and non-browser text bodies are unchanged.
// Each page gets one action: the link that matches its message. The header
// already offers the storefront and Activity, so the card does not repeat them.
const BACK_TO_ACTIVITY = Object.freeze({ label: 'Back to Activity', href: '/demo/log' });
const CONSOLE_ERROR_COPY = Object.freeze({
  404: Object.freeze({
    heading: 'We could not find that page.',
    message: 'The link may be out of date, or the page may have moved.',
    action: BACK_TO_ACTIVITY,
  }),
  // Raised when the console has no usable merchant accounts: missing Sandbox
  // credentials as well as a failed lookup, so the copy does not blame Braintree.
  503: Object.freeze({
    heading: 'Payments are paused.',
    message: 'The console does not have the merchant accounts it needs, so it cannot run payments yet. The storefront still works.',
    action: Object.freeze({ label: 'Open the readiness check', href: '/demo/preflight' }),
  }),
  500: Object.freeze({
    heading: 'The demo could not complete that request.',
    message: 'Something went wrong on the demo server. Try the step again.',
    action: BACK_TO_ACTIVITY,
  }),
  generic: Object.freeze({
    heading: 'That request could not be completed.',
    message: 'Try the step again.',
    action: BACK_TO_ACTIVITY,
  }),
});

// Browser page navigations get the branded page; API clients and other
// non-browser callers keep the bodies they already receive.
function wantsConsolePage(req) {
  return !isApiRequest(req) && req.accepts(['json', 'html']) === 'html';
}

function renderConsoleError(res, status, copy = CONSOLE_ERROR_COPY.generic) {
  const fallback = `${copy.heading} ${copy.message}`;
  res.status(status).render(
    'error',
    { layout: false, title: copy.heading, status, heading: copy.heading, message: copy.message, action: copy.action },
    (error, html) => {
      if (error) {
        if (!res.headersSent) res.type('text/plain').send(fallback);
        return;
      }
      if (!res.headersSent) res.send(html);
    }
  );
}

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

const LOCAL_ONLY_MESSAGE =
  'The merchant console only runs on the presenting computer. Open it at http://localhost on that machine.';
const LOCAL_ONLY_COPY = Object.freeze({
  heading: 'The merchant console runs on the presenting computer.',
  message: 'Open it there. The storefront is still available here.',
});
// HOST set to one specific address means the console never listens on
// localhost, so the default instruction would send the reader to a dead address.
const LOCAL_ONLY_SINGLE_HOST_MESSAGE =
  'The merchant console only runs on the presenting computer. Because HOST is set to a single address, restart the demo with HOST=0.0.0.0, then open http://localhost on that computer.';
const LOCAL_ONLY_SINGLE_HOST_COPY = Object.freeze({
  heading: 'The merchant console runs on the presenting computer.',
  message: 'The console only opens on the presenting computer. Open it there. The storefront is still available here.',
});
function localOnlyRefusal(environment = process.env) {
  const host = String(environment.HOST || '').trim();
  const singleHost = host !== '' && !isLoopbackHost(host) && !isWildcardHost(host);
  return singleHost
    ? { message: LOCAL_ONLY_SINGLE_HOST_MESSAGE, copy: LOCAL_ONLY_SINGLE_HOST_COPY }
    : { message: LOCAL_ONLY_MESSAGE, copy: LOCAL_ONLY_COPY };
}
const CROSS_SITE_MESSAGE =
  'The merchant console only accepts actions started from its own pages. Go back to the console and try again.';
const CROSS_SITE_COPY = Object.freeze({
  heading: 'This action came from another website.',
  message: 'For safety, the merchant console only accepts actions started from its own pages. Use the browser Back button and try again.',
});

// Forbidden pages carry no console navigation: a remote viewer would only hit
// another 403 from those links.
function renderForbiddenPage(res, copy) {
  const fallback = `${copy.heading} ${copy.message}`;
  res.status(403).render(
    'forbidden',
    { layout: false, title: copy.heading, heading: copy.heading, message: copy.message },
    (error, html) => {
      if (error) {
        if (!res.headersSent) res.type('text/plain').send(fallback);
        return;
      }
      if (!res.headersSent) res.send(html);
    }
  );
}

function requireLocalConsole({ environment = process.env } = {}) {
  return function requireLocalConsoleRequest(req, res, next) {
    if (consoleReachable(req, environment)) return next();
    const refusal = localOnlyRefusal(environment);
    if (isApiRequest(req)) {
      return res.status(403).json({
        success: false,
        error: { code: 'CONSOLE_LOCAL_ONLY', message: refusal.message },
      });
    }
    if (wantsConsolePage(req)) return renderForbiddenPage(res, refusal.copy);
    return res.status(403).type('text/plain').send(refusal.message);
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
  if (isApiRequest(req)) {
    return res.status(403).json({
      success: false,
      error: { code: 'CONSOLE_CROSS_SITE_REQUEST', message: CROSS_SITE_MESSAGE },
    });
  }
  if (wantsConsolePage(req)) return renderForbiddenPage(res, CROSS_SITE_COPY);
  return res.status(403).type('text/plain').send(CROSS_SITE_MESSAGE);
}

/**
 * Build the console as an Express sub-app with its own view engine, static
 * files and error handling. Routers are mounted directly on the sub-app in a
 * fixed order (specific paths before `/demo` and `/api/demo`); tests may
 * inject replacements through `routers`.
 */
function createRoutingDemoApp({
  routers = {},
  catalogService,
  store,
  getAdditionalActivity = () => [],
  environment = process.env,
} = {}) {
  const app = express();
  const healthCatalog = () => catalogService || getRuntimeCatalogService();
  const consolePaths = ['/demo', '/api/demo', '/health'];

  app.set('views', VIEWS_DIRECTORY);
  app.engine('hbs', createViewEngine().engine);
  app.set('view engine', 'hbs');

  // Every request, storefront included, learns whether the console is reachable
  // from where it came, so the storefront's Merchant console menu shows only where it
  // works. Only the console's own paths are guarded and parsed below.
  app.use((req, res, next) => {
    res.locals.consoleAvailable = consoleReachable(req, environment);
    next();
  });
  // Only console requests are guarded and parsed here; everything else falls
  // through to the host untouched. Parse errors reach the handlers below.
  app.use(consolePaths, setFrameHeaders);
  app.use(consolePaths, requireLocalConsole({ environment }));
  app.use(consolePaths, requireSameOriginWrites);
  app.use(consolePaths, express.json(), express.urlencoded({ extended: false }));
  app.use(express.static(PUBLIC_DIRECTORY));

  app.get('/health', (req, res) => {
    res.json(buildHealthStatus(healthCatalog()));
  });

  app.use('/demo/log', routers.demoLog || require('./routes/demo-log'));
  app.use('/demo/disputes', routers.demoDisputes || require('./routes/demo-disputes'));
  app.use('/demo/preflight', routers.demoPreflight || require('./routes/demo-preflight'));
  app.use('/demo/routes', routers.demoRoutes || require('./routes/demo-routes'));
  app.use('/demo/reports', routers.demoReports || require('./routes/demo-reports'));
  app.use('/demo', routers.demo || require('./routes/demo'));
  app.use(
    '/api/demo/transactions',
    routers.demoOperations || require('./routes/demo-operations')
  );
  app.use(
    '/api/demo/recurring',
    routers.demoRecurringApi || require('./routes/demo-recurring-api')
  );

  // Console-owned webhook feed (the receiver itself runs in webhook-server.js).
  // The feed reads the gateway identity from the live catalog, the same source
  // the disputes and payment views use, so the two never disagree.
  const webhookActivity = createWebhookRouter({
    ...(store ? { store } : {}),
    getAdditionalActivity,
    getGatewayMerchantId: () => {
      try {
        return healthCatalog().getState().gatewayMerchantId || null;
      } catch {
        return null;
      }
    },
  });
  app.use('/api/demo/webhooks', (req, res, next) => {
    if (req.method === 'GET' && req.path === '/activity') return webhookActivity(req, res, next);
    return next();
  });
  app.use('/api/demo', routers.demoApi || require('./routes/demo-api'));

  // Anything else under the console's namespaces ends here; other paths fall
  // through to the host application.
  app.use(['/demo', '/api/demo'], (req, res) => {
    if (isApiRequest(req)) {
      return res.status(404).json({ success: false, error: 'API endpoint not found.' });
    }
    if (wantsConsolePage(req)) return renderConsoleError(res, 404, CONSOLE_ERROR_COPY[404]);
    return res.status(404).send('Page not found.');
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.code === 'CATALOG_UNAVAILABLE') {
      if (isApiRequest(req)) {
        return res.status(503).json({
          success: false,
          error: {
            code: 'CATALOG_UNAVAILABLE',
            message: 'Payments are paused. The console does not have the merchant accounts yet. Check the readiness page, then try again.',
          },
        });
      }
      if (wantsConsolePage(req)) return renderConsoleError(res, 503, CONSOLE_ERROR_COPY[503]);
      return res
        .status(503)
        .type('text/plain')
        .send('Payments are paused. The console does not have the merchant accounts yet. Check the readiness page, then try again.');
    }
    return next(error);
  });

  app.use((error, req, res, _next) => {
    const status = error.statusCode || 500;
    if (status >= 500) console.error(error);
    if (wantsConsolePage(req)) {
      const copy = status === 500 ? CONSOLE_ERROR_COPY[500] : CONSOLE_ERROR_COPY.generic;
      return renderConsoleError(res, status, copy);
    }
    res.status(status).json({
      success: false,
      error: status >= 500 ? 'Braintree request failed.' : error.message,
    });
  });

  return app;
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

function networkAddresses(interfaces = os.networkInterfaces()) {
  return Object.values(interfaces)
    .flat()
    .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
    .map((entry) => entry.address);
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
  const lines = [];
  const warnings = [];

  if (publicConsole(environment)) {
    // Render names the public address; elsewhere fall back to this host.
    const site = String(environment.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
    const base = site ||
      (isLoopbackHost(host) || isWildcardHost(host) ? local : `http://${displayHost(host)}:${port}`);
    lines.push(`Shopper storefront: ${base}/`);
    lines.push(`Merchant console, open to anyone who can reach this site: ${base}/demo`);
    warnings.push(
      'The merchant console (payments, refunds, captures, disputes and Reset demo) is open to anyone who can reach this site. It uses the Braintree Sandbox only. Editing the routing rules still needs the presenter passcode. Set ROUTING_DEMO_PUBLIC_CONSOLE=false to keep the console on the presenting computer.'
    );
    return { lines, warnings };
  }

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

  if (remote) {
    warnings.push(
      'ROUTING_DEMO_ALLOW_REMOTE=true: the merchant console (payments, refunds, captures and disputes) accepts requests from devices on your network that open it by IP address or by this computer\'s name. Other names are refused. Only use this on a network you trust, and remove the setting afterwards.'
    );
  }
  return { lines, warnings };
}

function createFailedCatalogService({ merchantId, message }) {
  const state = emptyCatalogState({
    status: 'failed',
    gatewayMerchantId: merchantId || null,
    error: {
      code: 'MERCHANT_ACCOUNT_DISCOVERY_FAILED',
      message,
    },
  });
  const unavailable = () => {
    throw new CatalogUnavailableError(message);
  };

  return Object.freeze({
    getState: () => structuredClone(state),
    refresh: async () => structuredClone(state),
    getMerchantAccounts: unavailable,
    getPublicMerchantAccounts: unavailable,
    getMerchantAccountByKey: unavailable,
    getMerchantAccountById: unavailable,
    getDefaultMerchantAccount: unavailable,
    hasMerchantAccountId: unavailable,
    assertMerchantAccountId: unavailable,
    getPlans: unavailable,
    getPlansForCurrency: unavailable,
    getPlanById: unavailable,
    assertPlanForRoute: unavailable,
  });
}

/**
 * Discover Sandbox merchant accounts for the console and install the result.
 * Every credential read comes from `environment`. `options.gatewayFactory` and
 * `options.catalogOptions` (discover, discoverPlans, policyLoader...) exist so
 * tests can run discovery against a fake gateway.
 */
async function configureRuntimeCatalog(
  environment = process.env,
  { gatewayFactory = createGateway, catalogOptions = {} } = {}
) {
  // A process configured for production, or with missing Sandbox credentials,
  // gets the safe "unavailable" state so the storefront keeps running and the
  // presenter can open the readiness check to see what is wrong.
  let service;
  try {
    assertSandboxConfiguration(environment);
  } catch (error) {
    service = createFailedCatalogService({
      merchantId: (readMerchantId(environment) || '').trim() || null,
      message: `${error.message} The merchant console only runs against a Braintree Sandbox.`,
    });
    setRuntimeCatalogService(service);
    return service.getState();
  }
  try {
    service = createCatalogService({
      ...catalogOptions,
      gateway: gatewayFactory(environment),
      merchantId: getConfiguredMerchantId(environment),
      environment: 'sandbox',
    });
  } catch {
    service = createFailedCatalogService({
      merchantId:
        (readMerchantId(environment) || '').trim() || null,
      message:
        'Braintree Sandbox configuration is unavailable. Check the server credentials and restart.',
    });
    setRuntimeCatalogService(service);
    return service.getState();
  }

  setRuntimeCatalogService(service);
  return service.refresh();
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function copyIfAbsent(source, target) {
  if (!(await fileExists(source))) return false;
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  try {
    await fs.copyFile(source, target, fsConstants.COPYFILE_EXCL);
  } catch (error) {
    if (error?.code === 'EEXIST') return false;
    throw error;
  }
  await fs.chmod(target, 0o600);
  return true;
}

const MIGRATION_MARKER = '.legacy-state-imported';

/**
 * Earlier builds kept the presenter's routing policy (and its baseline) in
 * config/routing-policies/ and the evidence log in data/runtime/events.json.
 * On the first start with this layout, copy whichever of those exist into the
 * console's data folder, then leave a marker so it never happens again (a
 * later "restore starting policy" must not be undone by a restart). Originals
 * are never modified or deleted, and existing files are never overwritten.
 */
async function migrateLegacyState({
  merchantId,
  dataDirectory = DATA_DIRECTORY,
  legacyPoliciesDirectory = LEGACY_POLICIES_DIRECTORY,
  policiesDirectory = POLICIES_DIRECTORY,
  legacyEventsFile = path.join(PROJECT_ROOT, 'data', 'runtime', 'events.json'),
  eventsFile = EVENTS_FILE,
  logger = console,
} = {}) {
  const marker = path.join(dataDirectory, MIGRATION_MARKER);
  if (await fileExists(marker)) return [];

  const copied = [];
  const skipped = [];
  // A file whose target already exists is kept as it is and recorded, so the
  // marker shows what was not imported. The marker is still written.
  const importFile = async (source, target, name) => {
    if (await copyIfAbsent(source, target)) {
      copied.push(name);
    } else if (await fileExists(source)) {
      skipped.push(name);
    }
  };
  if (typeof merchantId === 'string' && /^[A-Za-z0-9_-]+$/.test(merchantId)) {
    for (const filename of [`${merchantId}.json`, `${merchantId}.presenter-baseline.json`]) {
      await importFile(
        path.join(legacyPoliciesDirectory, filename),
        path.join(policiesDirectory, filename),
        filename
      );
    }
  }
  await importFile(legacyEventsFile, eventsFile, path.basename(eventsFile));

  await fs.mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const skippedNote = skipped.length > 0 ? ` skipped (already present): ${skipped.join(' ')}` : '';
  await fs.writeFile(
    marker,
    `${new Date().toISOString()} ${copied.join(' ')}${skippedNote}\n`,
    { mode: 0o600 }
  );
  if (copied.length > 0) {
    logger.log?.(`Imported existing console state (${copied.join(', ')}) into ${dataDirectory}.`);
  }
  if (skipped.length > 0) {
    logger.warn?.(
      `Kept existing console state in ${dataDirectory}, not overwritten: ${skipped.join(', ')}.`
    );
  }
  return copied;
}

/**
 * Run the console's start-up work: import any legacy local state once, then
 * perform read-only merchant-account and plan discovery. Never throws: any
 * failure leaves the console in a safe "gateway unavailable" state while the
 * host keeps serving.
 */
async function startRoutingDemo({
  environment = process.env,
  logger = console,
  migration = {},
  catalog = {},
} = {}) {
  try {
    await migrateLegacyState({
      merchantId: (readMerchantId(environment) || '').trim(),
      logger,
      ...migration,
    });
  } catch (error) {
    logger.warn?.(`Could not import earlier console state: ${error.message}`);
  }

  let discovery;
  try {
    discovery = await configureRuntimeCatalog(environment, catalog);
  } catch (error) {
    logger.warn?.(`Gateway discovery failed: ${error.message}`);
    return null;
  }
  if (discovery.status === 'ok') {
    logger.log?.(`Discovered ${discovery.accounts.length} Braintree Sandbox merchant accounts.`);
  } else {
    logger.warn?.(
      `Gateway discovery unavailable: ${discovery.error?.message || 'Unknown error'}`
    );
  }
  return discovery;
}

module.exports = {
  buildHealthStatus,
  configureRuntimeCatalog,
  createFailedCatalogService,
  createRoutingDemoApp,
  describeConsoleAccess,
  getServerHost,
  isLoopbackHost,
  isLocalRequest,
  migrateLegacyState,
  publicConsole,
  remoteConsoleAllowed,
  requireLocalConsole,
  requireSameOriginWrites,
  startRoutingDemo,
};
