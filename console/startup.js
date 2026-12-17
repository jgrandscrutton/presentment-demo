'use strict';

/**
 * Console start-up. startConsole() runs once from server.js: it imports any
 * legacy local state, then discovers the Sandbox merchant accounts and installs
 * the runtime catalogue. Discovery failures leave a safe "unavailable" catalogue
 * so the storefront keeps running. The pieces are exported for the tests.
 */

const fs = require('node:fs/promises');
const { constants: fsConstants } = require('node:fs');
const path = require('node:path');

const {
  assertSandboxConfiguration,
  createGateway,
  getConfiguredMerchantId,
} = require('./lib/braintree/gateway');
const { readMerchantId } = require('./env');
const { SAFE_IDENTIFIER_PATTERN } = require('./lib/values');
const { CatalogUnavailableError } = require('./lib/catalog/errors');
const {
  emptyCatalogState,
  setRuntimeCatalogService,
} = require('./lib/catalog/runtime');
const { createCatalogService } = require('./lib/catalog/service');
const {
  DATA_DIRECTORY,
  EVENTS_FILE,
  LEGACY_POLICIES_DIRECTORY,
  POLICIES_DIRECTORY,
  REPO_ROOT,
} = require('./paths');

function trimmedMerchantId(environment) {
  return (readMerchantId(environment) || '').trim();
}

// A catalogue that answers every lookup with the same "unavailable" error, so
// the readiness page can show why payments are paused.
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

function installFailedCatalog(environment, message) {
  const service = createFailedCatalogService({
    merchantId: trimmedMerchantId(environment) || null,
    message,
  });
  setRuntimeCatalogService(service);
  return service.getState();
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
  try {
    assertSandboxConfiguration(environment);
  } catch (error) {
    return installFailedCatalog(
      environment,
      `${error.message} The merchant console only runs against a Braintree Sandbox.`
    );
  }

  let service;
  try {
    service = createCatalogService({
      ...catalogOptions,
      gateway: gatewayFactory(environment),
      merchantId: getConfiguredMerchantId(environment),
      environment: 'sandbox',
    });
  } catch {
    return installFailedCatalog(
      environment,
      'Braintree Sandbox configuration is unavailable. Check the server credentials and restart.'
    );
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

// The files to import, each with its source, target and the name the marker records:
// the routing policy and its baseline for this merchant account, then the evidence log.
function legacyImports({
  merchantId,
  legacyPoliciesDirectory,
  policiesDirectory,
  legacyEventsFile,
  eventsFile,
}) {
  const imports = [];
  if (typeof merchantId === 'string' && SAFE_IDENTIFIER_PATTERN.test(merchantId)) {
    for (const filename of [`${merchantId}.json`, `${merchantId}.presenter-baseline.json`]) {
      imports.push({
        source: path.join(legacyPoliciesDirectory, filename),
        target: path.join(policiesDirectory, filename),
        name: filename,
      });
    }
  }
  imports.push({ source: legacyEventsFile, target: eventsFile, name: path.basename(eventsFile) });
  return imports;
}

// A file whose target already exists is kept as it is and recorded as skipped,
// so the marker shows what was not imported.
async function importLegacyFiles(imports) {
  const copied = [];
  const skipped = [];
  for (const { source, target, name } of imports) {
    if (await copyIfAbsent(source, target)) {
      copied.push(name);
    } else if (await fileExists(source)) {
      skipped.push(name);
    }
  }
  return { copied, skipped };
}

// Written even when nothing was copied, so the import never runs again.
async function writeMigrationMarker(marker, dataDirectory, copied, skipped) {
  await fs.mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const skippedNote = skipped.length > 0 ? ` skipped (already present): ${skipped.join(' ')}` : '';
  await fs.writeFile(
    marker,
    `${new Date().toISOString()} ${copied.join(' ')}${skippedNote}\n`,
    { mode: 0o600 }
  );
}

function reportMigration(logger, dataDirectory, copied, skipped) {
  if (copied.length > 0) {
    logger.log?.(`Imported existing console state (${copied.join(', ')}) into ${dataDirectory}.`);
  }
  if (skipped.length > 0) {
    logger.warn?.(
      `Kept existing console state in ${dataDirectory}, not overwritten: ${skipped.join(', ')}.`
    );
  }
}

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
  legacyEventsFile = path.join(REPO_ROOT, 'data', 'runtime', 'events.json'),
  eventsFile = EVENTS_FILE,
  logger = console,
} = {}) {
  const marker = path.join(dataDirectory, MIGRATION_MARKER);
  if (await fileExists(marker)) return [];

  const { copied, skipped } = await importLegacyFiles(legacyImports({
    merchantId,
    legacyPoliciesDirectory,
    policiesDirectory,
    legacyEventsFile,
    eventsFile,
  }));
  await writeMigrationMarker(marker, dataDirectory, copied, skipped);
  reportMigration(logger, dataDirectory, copied, skipped);
  return copied;
}

/**
 * Run the console's start-up work: import any legacy local state once, then
 * perform read-only merchant-account and plan discovery. Never throws: any
 * failure leaves the console in a safe "gateway unavailable" state while the
 * host keeps serving.
 */
async function startConsole({
  environment = process.env,
  logger = console,
  migration = {},
  catalog = {},
} = {}) {
  try {
    await migrateLegacyState({
      merchantId: trimmedMerchantId(environment),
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
  configureRuntimeCatalog,
  createFailedCatalogService,
  migrateLegacyState,
  startConsole,
};
