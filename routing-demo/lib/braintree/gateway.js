'use strict';

const {
  CatalogUnavailableError,
  MerchantAccountNotFoundError,
} = require('../catalog/errors');
const { getRuntimeCatalogService } = require('../catalog/runtime');
const { createReportingOperations } = require('./reporting');
const {
  createGateway,
  createGatewayClient,
  getGateway,
  getGatewayClient,
} = require('./client');
const {
  assertSandboxConfiguration,
  getConfiguredMerchantId,
} = require('./config');
const {
  DisputeMerchantAccountMismatchError,
  IdentifierRequiredError,
  InvalidTransactionSourceError,
  MerchantAccountIdRequiredError,
  SubscriptionMerchantAccountMismatchError,
  TransactionIdRequiredError,
  TransactionMerchantAccountMismatchError,
  UnknownMerchantAccountError,
} = require('./errors');

module.exports = {
  assertSandboxConfiguration,
  CatalogUnavailableError,
  DisputeMerchantAccountMismatchError,
  IdentifierRequiredError,
  InvalidTransactionSourceError,
  MerchantAccountIdRequiredError,
  SubscriptionMerchantAccountMismatchError,
  TransactionIdRequiredError,
  TransactionMerchantAccountMismatchError,
  UnknownMerchantAccountError,
  createGateway,
  createGatewayClient,
  getConfiguredMerchantId,
  getGateway,
  getGatewayClient,
};

// Read-only reporting operations (transaction search and settlement summaries).
// Built lazily on the same SDK gateway; merchant account IDs are checked against
// the live catalog, as the transaction operations are.
let defaultReportingClient;

function getReportingClient() {
  if (!defaultReportingClient) {
    defaultReportingClient = createReportingOperations({
      gateway: getGateway(),
      validateMerchantAccountId(merchantAccountId) {
        try {
          return getRuntimeCatalogService().assertMerchantAccountId(merchantAccountId);
        } catch (error) {
          if (error instanceof MerchantAccountNotFoundError) {
            throw new UnknownMerchantAccountError(merchantAccountId);
          }
          throw error;
        }
      },
    });
  }
  return defaultReportingClient;
}

module.exports.getReportingClient = getReportingClient;
