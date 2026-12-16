'use strict';

// The one entry point the console uses for Braintree: the Sandbox gateway, the
// operation client, the read-only reporting client and the configuration checks.
// Routes, domain modules and webhook-server.js import Braintree from here, not
// from the operation modules. Error classes come from ./errors.js and ../catalog/errors.js.

const { getRuntimeCatalogService } = require('../catalog/runtime');
const {
  createGateway,
  createGatewayClient,
  createMerchantAccountValidator,
  getGateway,
  getGatewayClient,
} = require('./client');
const { createReportingOperations } = require('./reporting');
const {
  assertSandboxConfiguration,
  getConfiguredMerchantId,
} = require('./config');

let defaultReportingClient;

// Read-only reporting operations (transaction search and settlement summaries).
// Built lazily on the same SDK gateway; merchant account IDs are checked against
// the live catalog, as the transaction operations are.
function getReportingClient() {
  if (!defaultReportingClient) {
    defaultReportingClient = createReportingOperations({
      gateway: getGateway(),
      validateMerchantAccountId: createMerchantAccountValidator(getRuntimeCatalogService),
    });
  }
  return defaultReportingClient;
}

module.exports = {
  assertSandboxConfiguration,
  createGateway,
  createGatewayClient,
  getConfiguredMerchantId,
  getGateway,
  getGatewayClient,
  getReportingClient,
};
