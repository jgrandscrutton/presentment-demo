'use strict';

/**
 * The merchant console as an Express sub-app: its own view engine, access guards,
 * static files, routers and error pages. storefront/app.js mounts it through
 * createConsoleApp(); the console's tests and smoke test do the same with
 * injected routers and catalogue. The page list the header renders is in pages.js.
 */

const path = require('node:path');
const express = require('express');

const {
  consoleReachable,
  requireLocalConsole,
  requireSameOriginWrites,
  setFrameHeaders,
} = require('./access');
const {
  CATALOG_UNAVAILABLE_MESSAGE,
  CONSOLE_ERROR_COPY,
  isApiRequest,
  renderConsoleError,
  wantsConsolePage,
} = require('./responses');
const { CONSOLE_NAV } = require('./pages');
const { getRuntimeCatalogService } = require('./lib/catalog/runtime');
const { createActivityRouter } = require('./routes/activity');
const { createApiRouter } = require('./routes/api');
const { createDisputesRouter } = require('./routes/disputes');
const { createPaymentsRouter } = require('./routes/payments');
const { createReadinessRouter } = require('./routes/readiness');
const { createRecurringApiRouter } = require('./routes/recurring-api');
const { createReportsRouter } = require('./routes/reports');
const { createRoutingRulesRouter } = require('./routes/routing-rules');
const { createTransactionsApiRouter } = require('./routes/transactions-api');
const { createWebhookRouter } = require('./routes/webhooks-api');
const { createViewEngine, VIEWS_DIRECTORY } = require('./view-engine');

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

// The feed must still answer when the catalogue is not installed yet.
function gatewayMerchantIdOrNull(catalogService) {
  try {
    return catalogService().getState().gatewayMerchantId || null;
  } catch {
    return null;
  }
}

/**
 * Build the console as an Express sub-app with its own view engine, static
 * files and error handling. Routers are mounted directly on the sub-app in a
 * fixed order (specific paths before `/demo` and `/api/demo`); tests may
 * inject replacements through `routers`.
 */
function createConsoleApp({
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
  // The page list the header and the storefront menu render (console/pages.js). An app
  // local, so every console view reads it, error pages included.
  app.locals.consoleNav = CONSOLE_NAV;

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

  // The page routers stay listed here rather than read from console/pages.js: the runner
  // mounts at /demo, not /demo/payments, and it must come after the specific pages.
  app.use('/demo/log', routers.activity || createActivityRouter());
  app.use('/demo/disputes', routers.disputes || createDisputesRouter());
  app.use('/demo/preflight', routers.readiness || createReadinessRouter());
  app.use('/demo/routes', routers.routingRules || createRoutingRulesRouter());
  app.use('/demo/reports', routers.reports || createReportsRouter());
  app.use('/demo', routers.payments || createPaymentsRouter());
  app.use('/api/demo/transactions', routers.transactionsApi || createTransactionsApiRouter());
  app.use('/api/demo/recurring', routers.recurringApi || createRecurringApiRouter());

  // Console-owned webhook feed (the receiver itself runs in webhook-server.js).
  // The feed reads the gateway identity from the live catalog, the same source
  // the disputes and payment views use, so the two never disagree.
  const webhookActivity = createWebhookRouter({
    ...(store ? { store } : {}),
    getAdditionalActivity,
    getGatewayMerchantId: () => gatewayMerchantIdOrNull(healthCatalog),
  });
  // Only the GET activity feed is mounted in this app. The signed Braintree
  // receiver is created by the same router module but is not served here.
  app.use('/api/demo/webhooks', (req, res, next) => {
    if (req.method === 'GET' && req.path === '/activity') return webhookActivity(req, res, next);
    return next();
  });
  app.use('/api/demo', routers.api || createApiRouter());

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
          error: { code: 'CATALOG_UNAVAILABLE', message: CATALOG_UNAVAILABLE_MESSAGE },
        });
      }
      if (wantsConsolePage(req)) return renderConsoleError(res, 503, CONSOLE_ERROR_COPY[503]);
      return res.status(503).type('text/plain').send(CATALOG_UNAVAILABLE_MESSAGE);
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

module.exports = {
  buildHealthStatus,
  createConsoleApp,
};
