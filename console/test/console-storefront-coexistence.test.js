'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Keep console state and storefront records out of the repository.
const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'routing-demo-coexistence-'));
process.env.ROUTING_DEMO_DATA_DIR = dataDirectory;
process.env.PAYMENTS_DB_PATH = ':memory:';
process.env.MERCHANT_ACCOUNT_ID = '';
process.env.MERCHANT_ID = 'integration-gateway';

// The storefront builds its Braintree gateway when loaded; give it a stub.
const storefrontAccount = { id: 'gbp-sandbox', default: true, currencyIsoCode: 'GBP' };
const storefrontGatewayPath = require.resolve('../../storefront/config/braintree');
require.cache[storefrontGatewayPath] = {
  id: storefrontGatewayPath,
  filename: storefrontGatewayPath,
  loaded: true,
  exports: {
    merchantAccount: {
      all: (callback) => callback(null, [storefrontAccount]),
      find: async () => storefrontAccount,
    },
    clientToken: { generate: async () => ({ clientToken: 'storefront-fixture' }) },
  },
};

const { getConfiguredMerchantId, createGateway } = require('../lib/braintree/gateway');
const {
  resetRuntimeCatalogServiceForTests,
  setRuntimeCatalogService,
} = require('../lib/catalog/runtime');

function fixtureCatalog() {
  const account = { key: 'cad-account', merchantAccountId: 'cad-account', label: 'CAD account',
    currency: 'CAD', status: 'active', isDefault: true, environment: 'sandbox',
    paymentTypes: ['one_time', 'recurring'], paymentMethods: ['card'],
    threeDSecurePolicy: 'optional', purpose: 'Integration fixture', roleSource: 'auto',
    assignmentState: 'assigned', paymentTypeSources: { one_time: 'auto', recurring: 'auto' },
    routingReasons: { one_time: 'Fixture account', recurring: 'Fixture account' } };
  const state = { status: 'ok', gatewayMerchantId: 'integration-gateway', accounts: [account],
    plans: [], warnings: [], policyStatus: 'auto', planDiscovery: { status: 'ok' } };
  return {
    getState: () => structuredClone(state),
    refresh: async () => structuredClone(state),
    getMerchantAccounts: () => [account],
    getPublicMerchantAccounts: () => [account],
    getMerchantAccountByKey: (key) => (key === account.key ? account : null),
    getMerchantAccountById: (id) => (id === account.merchantAccountId ? account : null),
    getDefaultMerchantAccount: () => account,
    hasMerchantAccountId: (id) => id === account.merchantAccountId,
    assertMerchantAccountId: (id) => {
      if (id !== account.merchantAccountId) throw new Error('Unknown merchant account');
      return id;
    },
    getPlans: () => [],
    getPlansForCurrency: () => [],
    getPlanById: () => null,
    assertPlanForRoute: () => {
      throw new Error('No plans in this fixture');
    },
  };
}

test('main storefront and merchant console coexist in one application', async (t) => {
  setRuntimeCatalogService(fixtureCatalog());
  t.after(() => {
    resetRuntimeCatalogServiceForTests();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  });

  const app = require('../../storefront/app');
  const server = await new Promise((resolve, reject) => {
    const candidate = app.listen(0, '127.0.0.1', () => resolve(candidate));
    candidate.once('error', reject);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  for (const route of ['/', '/devices', '/plans', '/basic']) {
    const response = await fetch(baseUrl + route);
    assert.equal(response.status, 200, route);
    assert.doesNotMatch(await response.text(), /class="routing-demo"/, route);
  }

  const demo = await fetch(baseUrl + '/demo');
  assert.equal(demo.status, 200);
  assert.equal(demo.headers.get('set-cookie'), null, 'console pages must not start shopper sessions');
  const html = await demo.text();
  assert.match(html, /class="routing-demo"/);

  const storefrontToken = await fetch(baseUrl + '/api/storefront/client-token');
  assert.equal(storefrontToken.status, 200);
  assert.equal((await storefrontToken.json()).clientToken, 'storefront-fixture',
    'the storefront client-token endpoint is served by the storefront, not the console');
  assert.equal((await fetch(baseUrl + '/api/client-token')).status, 404, 'the unused storefront client-token route is gone');

  const preview = await fetch(baseUrl + '/api/demo/route-preview', { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ currency: 'CAD', paymentType: 'recurring' }) });
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).route.account.merchantAccountId, 'cad-account');

  const health = await fetch(baseUrl + '/health');
  assert.equal((await health.json()).gatewayMerchantId, 'integration-gateway');

  const storefrontActivity = await fetch(baseUrl + '/api/webhooks/activity');
  const storefrontBody = await storefrontActivity.json();
  assert.equal(storefrontActivity.status, 200);
  assert.deepEqual(Object.keys(storefrontBody).sort(), ['count', 'events'],
    'the storefront keeps its own webhook activity endpoint');

  const consoleActivity = await fetch(baseUrl + '/api/demo/webhooks/activity');
  const consoleBody = await consoleActivity.json();
  assert.equal(consoleActivity.status, 200);
  assert.equal(consoleBody.success, true);
  assert.ok(Array.isArray(consoleBody.disputes));
});

test('Routing demo accepts Braintree credential names and retains Sandbox enforcement', () => {
  const configuration = { BRAINTREE_ENVIRONMENT: 'sandbox', BRAINTREE_MERCHANT_ID: 'canonical-merchant',
    BRAINTREE_PUBLIC_KEY: 'dummy-public', BRAINTREE_PRIVATE_KEY: 'dummy-private', MERCHANT_ID: 'legacy-merchant' };
  assert.equal(getConfiguredMerchantId(configuration), 'canonical-merchant');
  assert.doesNotThrow(() => createGateway(configuration));
  assert.throws(() => createGateway({ ...configuration, BRAINTREE_ENVIRONMENT: 'production' }), /Sandbox/);
  assert.equal(getConfiguredMerchantId({ MERCHANT_ID: 'legacy-merchant' }), 'legacy-merchant');
});
