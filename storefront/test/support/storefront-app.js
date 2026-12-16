'use strict';

// Test-only start-up for the storefront app. Installs a Braintree gateway stub before
// the app loads, so no test can reach Braintree, then listens on a random loopback port.

const { listen, close, createBrowser } = require('./http');

const gatewayPath = require.resolve('../../config/braintree');

async function startStorefront(gateway) {
  require.cache[gatewayPath] = { id: gatewayPath, filename: gatewayPath, loaded: true, exports: gateway };
  process.env.MERCHANT_ACCOUNT_ID = '';
  process.env.PAYMENTS_DB_PATH = ':memory:';
  const app = require('../../app');
  const server = await listen(app);
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app,
    base,
    port: server.address().port,
    browser: () => createBrowser(base),
    stop: () => close(server),
  };
}

module.exports = { startStorefront };
