'use strict';

// Helpers shared by the three Sandbox verifier scripts (verify-routing.js,
// verify-lifecycle.js and verify-recurring.js): runtime catalogue discovery, redaction
// of secrets from printed output, and table printing. Only those scripts require it.
// Each script loads .env before requiring this module, so it reads no environment at
// require time.

const { getConfiguredMerchantId, getGateway } = require('../lib/braintree/gateway');
const { createCatalogService } = require('../lib/catalog/service');
const { setRuntimeCatalogService } = require('../lib/catalog/runtime');
const { redact } = require('../lib/inspector/redact');

const CREDENTIAL_ENVIRONMENT_NAMES = Object.freeze([
  'MERCHANT_ID',
  'PUBLIC_KEY',
  'PRIVATE_KEY',
  'BRAINTREE_MERCHANT_ID',
  'BRAINTREE_PUBLIC_KEY',
  'BRAINTREE_PRIVATE_KEY',
]);

// The configured Braintree credentials that must never be printed. Read when a
// script runs, not when this module is required.
function configuredCredentialValues() {
  return CREDENTIAL_ENVIRONMENT_NAMES
    .map((name) => process.env[name])
    .filter((value) => typeof value === 'string' && value.trim() !== '');
}

// Returns a registry that replaces each known secret with [REDACTED] and then applies
// the console's general redaction. Values can be added during a run, for example a
// vaulted payment-method token.
function createSecretRegistry(initialValues = []) {
  const values = new Set(initialValues);
  return {
    add(value) {
      values.add(value);
    },
    redact(value) {
      let safe = typeof value === 'string' ? value : String(value ?? '');
      for (const secret of values) {
        safe = safe.split(secret).join('[REDACTED]');
      }
      return redact(safe);
    },
  };
}

// Discovers the merchant accounts and plans through the Sandbox gateway and makes them
// the runtime catalogue, as the console does at startup. Throws when account discovery
// fails.
async function discoverRuntimeCatalog() {
  const merchantId = getConfiguredMerchantId();
  const catalogService = createCatalogService({
    gateway: getGateway(),
    merchantId,
    environment: 'sandbox',
  });
  setRuntimeCatalogService(catalogService);

  const state = await catalogService.refresh();
  if (state.status !== 'ok') {
    throw new Error(
      `Merchant account discovery failed: ${state.error?.message || 'no usable catalog was returned'}`
    );
  }
  return { catalogService, state };
}

function printTable(title, rows) {
  console.log(title);
  console.table(rows);
}

module.exports = {
  configuredCredentialValues,
  createSecretRegistry,
  discoverRuntimeCatalog,
  printTable,
};
