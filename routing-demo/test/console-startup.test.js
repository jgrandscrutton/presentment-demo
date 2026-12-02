'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  configureRuntimeCatalog,
  migrateLegacyState,
  startRoutingDemo,
} = require('..');
const { PROJECT_ROOT, resolveDataDirectory } = require('../paths');
const { getRuntimeCatalogService, resetRuntimeCatalogServiceForTests } = require('../lib/catalog/runtime');
const { normalizeMerchantAccount } = require('../lib/braintree/discover-merchant-accounts');

const quiet = { log() {}, warn() {} };

function legacyLayout(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'routing-demo-migration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const legacyPolicies = path.join(root, 'config', 'routing-policies');
  fs.mkdirSync(legacyPolicies, { recursive: true });
  fs.writeFileSync(path.join(legacyPolicies, 'gateway-a.json'), '{"policy":"legacy"}\n');
  fs.writeFileSync(path.join(legacyPolicies, 'gateway-a.presenter-baseline.json'), '{"baseline":true}\n');
  fs.mkdirSync(path.join(root, 'data', 'runtime'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data', 'runtime', 'events.json'), '[]\n');
  const dataDirectory = path.join(root, 'data', 'runtime', 'routing-demo');
  return {
    root,
    options: {
      merchantId: 'gateway-a',
      dataDirectory,
      legacyPoliciesDirectory: legacyPolicies,
      policiesDirectory: path.join(dataDirectory, 'routing-policies'),
      legacyEventsFile: path.join(root, 'data', 'runtime', 'events.json'),
      eventsFile: path.join(dataDirectory, 'events.json'),
      logger: quiet,
    },
  };
}

test('legacy policy, baseline and event log are imported once, without overwriting', async (t) => {
  const { options } = legacyLayout(t);
  fs.mkdirSync(options.policiesDirectory, { recursive: true });
  fs.writeFileSync(path.join(options.policiesDirectory, 'gateway-a.json'), '{"policy":"current"}\n');

  const copied = await migrateLegacyState(options);

  assert.deepEqual(copied, ['gateway-a.presenter-baseline.json', 'events.json']);
  assert.equal(
    fs.readFileSync(path.join(options.policiesDirectory, 'gateway-a.json'), 'utf8'),
    '{"policy":"current"}\n',
    'an existing policy is never overwritten'
  );
  assert.equal(fs.statSync(options.eventsFile).mode & 0o777, 0o600);
  assert.ok(fs.existsSync(path.join(options.dataDirectory, '.legacy-state-imported')));
});

test('a restart after import never brings a deleted policy back', async (t) => {
  const { options } = legacyLayout(t);
  assert.deepEqual(await migrateLegacyState(options), [
    'gateway-a.json',
    'gateway-a.presenter-baseline.json',
    'events.json',
  ]);

  // "Restore starting policy" can delete the policy file; a restart must not undo that.
  fs.rmSync(path.join(options.policiesDirectory, 'gateway-a.json'));
  assert.deepEqual(await migrateLegacyState(options), []);
  assert.equal(fs.existsSync(path.join(options.policiesDirectory, 'gateway-a.json')), false);
});

test('an event log that already exists is kept, recorded in the marker and reported, and the marker is still written', async (t) => {
  const { options } = legacyLayout(t);
  fs.mkdirSync(options.dataDirectory, { recursive: true });
  fs.writeFileSync(options.eventsFile, '[{"id":"current"}]\n');
  const warnings = [];

  const copied = await migrateLegacyState({
    ...options,
    logger: { log() {}, warn: (message) => warnings.push(message) },
  });

  assert.deepEqual(copied, ['gateway-a.json', 'gateway-a.presenter-baseline.json']);
  assert.equal(fs.readFileSync(options.eventsFile, 'utf8'), '[{"id":"current"}]\n', 'the current log is never overwritten');
  const marker = fs.readFileSync(path.join(options.dataDirectory, '.legacy-state-imported'), 'utf8');
  assert.match(marker, /skipped \(already present\): events\.json/);
  assert.ok(warnings.some((message) => /not overwritten: events\.json/.test(message)));

  assert.deepEqual(await migrateLegacyState(options), [], 'a later start does not import again');
});

test('an unsafe merchant ID never builds policy paths but the event log is still imported', async (t) => {
  const { options } = legacyLayout(t);
  assert.deepEqual(await migrateLegacyState({ ...options, merchantId: '../gateway-a' }), ['events.json']);
});

test('the data folder defaults under data/runtime and honours ROUTING_DEMO_DATA_DIR', () => {
  assert.equal(resolveDataDirectory({}), path.join(PROJECT_ROOT, 'data', 'runtime', 'routing-demo'));
  assert.equal(
    resolveDataDirectory({ ROUTING_DEMO_DATA_DIR: './tmp/console-state' }),
    path.join(PROJECT_ROOT, 'tmp', 'console-state')
  );
  const absolute = path.join(os.tmpdir(), 'console-state');
  assert.equal(resolveDataDirectory({ ROUTING_DEMO_DATA_DIR: absolute }), absolute);
  assert.equal(resolveDataDirectory({ ROUTING_DEMO_DATA_DIR: '   ' }), resolveDataDirectory({}));
});

test('a non-Sandbox environment leaves a safe unavailable console instead of throwing', async (t) => {
  t.after(() => resetRuntimeCatalogServiceForTests());
  const state = await configureRuntimeCatalog({
    BRAINTREE_ENVIRONMENT: 'production',
    MERCHANT_ID: 'gateway-a',
  });

  assert.equal(state.status, 'failed');
  assert.equal(state.gatewayMerchantId, 'gateway-a');
  assert.match(state.error.message, /Sandbox/);
  assert.equal(getRuntimeCatalogService().getState().status, 'failed');
  assert.throws(() => getRuntimeCatalogService().getMerchantAccounts(), { code: 'CATALOG_UNAVAILABLE' });
});

test('startRoutingDemo never throws and reports the unavailable state', async (t) => {
  const { options } = legacyLayout(t);
  t.after(() => resetRuntimeCatalogServiceForTests());
  const warnings = [];
  const discovery = await startRoutingDemo({
    environment: { BRAINTREE_ENVIRONMENT: 'production', MERCHANT_ID: 'gateway-a' },
    logger: { log() {}, warn: (message) => warnings.push(message) },
    migration: options,
  });

  assert.equal(discovery.status, 'failed');
  assert.ok(warnings.some((message) => /Gateway discovery unavailable/.test(message)));
});

test('successful discovery reads the passed environment, installs the catalog and reports the account count', async (t) => {
  const { options } = legacyLayout(t);
  t.after(() => resetRuntimeCatalogServiceForTests());
  const environment = { BRAINTREE_ENVIRONMENT: 'sandbox', MERCHANT_ID: 'gateway-a', PUBLIC_KEY: 'public', PRIVATE_KEY: 'private' };
  const seen = {};
  const logs = [];
  const discovery = await startRoutingDemo({
    environment,
    logger: { log: (message) => logs.push(message), warn: (message) => logs.push(message) },
    migration: options,
    catalog: {
      gatewayFactory: (received) => {
        seen.environment = received;
        return {};
      },
      catalogOptions: {
        discover: async () => [normalizeMerchantAccount({
          id: 'gateway-a-default',
          currencyIsoCode: 'GBP',
          status: 'active',
          default: true,
        })],
        discoverPlans: async () => ({ plans: [], warnings: [] }),
        policyLoader: async () => ({ policy: null, source: 'none', warnings: [] }),
      },
    },
  });

  assert.equal(seen.environment, environment, 'the gateway is built from the environment it was given');
  assert.equal(discovery.status, 'ok');
  assert.equal(discovery.gatewayMerchantId, 'gateway-a');
  assert.equal(getRuntimeCatalogService().getState().status, 'ok');
  assert.equal(getRuntimeCatalogService().getMerchantAccounts().length, 1);
  assert.ok(logs.includes('Discovered 1 Braintree Sandbox merchant accounts.'));
});

test('missing Sandbox credentials leave the safe unavailable state with the Sandbox message', async (t) => {
  const { options } = legacyLayout(t);
  t.after(() => resetRuntimeCatalogServiceForTests());
  const discovery = await startRoutingDemo({
    environment: { BRAINTREE_ENVIRONMENT: 'sandbox', MERCHANT_ID: 'gateway-a' },
    logger: quiet,
    migration: options,
  });

  assert.equal(discovery.status, 'failed');
  assert.equal(discovery.gatewayMerchantId, 'gateway-a');
  assert.match(discovery.error.message, /Braintree Sandbox configuration is unavailable/);
  assert.equal(getRuntimeCatalogService().getState().status, 'failed');
});
