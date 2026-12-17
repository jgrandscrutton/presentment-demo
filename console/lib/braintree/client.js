'use strict';

// Builds the Braintree SDK gateway (Sandbox only) and the operation client the
// console calls. Each operation is a small factory in its own module; this file
// wires them to one gateway and one merchant-account check. Used through
// ./gateway.js.

const braintree = require('braintree');
const {
  CatalogUnavailableError,
  MerchantAccountNotFoundError,
} = require('../catalog/errors');
const { getRuntimeCatalogService } = require('../catalog/runtime');
const { assertSandboxConfiguration, readSandboxCredentials } = require('./config');
const { UnknownMerchantAccountError } = require('./errors');
const { createDisputeOperations } = require('./disputes');
const { createSubscriptionOperations } = require('./subscriptions');
const { createTransactionLifecycleOperations } = require('./transaction-lifecycle');
const { createTransactionOperations } = require('./transactions');
const { createVaultOperations } = require('./vault');
const { createWebhookOperations } = require('./webhooks');

// Returns the check every operation runs before a Braintree call: the merchant
// account must be active in the catalog the service reports at that moment.
// `getCatalogService` is called per check, so a refresh takes effect at once.
function createMerchantAccountValidator(getCatalogService) {
  return function validateMerchantAccountId(merchantAccountId) {
    const service = getCatalogService();
    if (!service || typeof service.assertMerchantAccountId !== 'function') {
      throw new CatalogUnavailableError(
        'Merchant account discovery has not been configured.'
      );
    }

    try {
      return service.assertMerchantAccountId(merchantAccountId);
    } catch (error) {
      if (error instanceof MerchantAccountNotFoundError) {
        throw new UnknownMerchantAccountError(merchantAccountId);
      }
      throw error;
    }
  };
}

function createGateway(environment = process.env) {
  assertSandboxConfiguration(environment);
  const credentials = readSandboxCredentials(environment);

  return new braintree.BraintreeGateway({
    environment: braintree.Environment.Sandbox,
    merchantId: credentials.MERCHANT_ID.trim(),
    publicKey: credentials.PUBLIC_KEY.trim(),
    privateKey: credentials.PRIVATE_KEY.trim(),
  });
}

function createGatewayClient(
  gateway,
  { catalogService, getCatalogService = getRuntimeCatalogService } = {}
) {
  if (!gateway?.clientToken?.generate || !gateway?.transaction?.sale) {
    throw new TypeError('A Braintree gateway with clientToken and transaction APIs is required');
  }

  if (catalogService && typeof catalogService.assertMerchantAccountId !== 'function') {
    throw new TypeError('The catalog service must validate merchant account IDs');
  }
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A merchant account catalog service is required');
  }

  const validateMerchantAccountId = createMerchantAccountValidator(
    () => catalogService || getCatalogService()
  );
  const context = { gateway, validateMerchantAccountId };

  return Object.freeze({
    ...createVaultOperations(context),
    ...createTransactionOperations(context),
    ...createTransactionLifecycleOperations(context),
    ...createSubscriptionOperations(context),
    ...createDisputeOperations(context),
    ...createWebhookOperations(context),
  });
}

let defaultGateway;
let defaultGatewayClient;

function getGateway() {
  if (!defaultGateway) defaultGateway = createGateway();
  return defaultGateway;
}

function getGatewayClient() {
  if (!defaultGatewayClient) {
    // The default client resolves the runtime service for every operation, so a
    // refresh immediately invalidates stale account IDs without recreating it.
    defaultGatewayClient = createGatewayClient(getGateway(), {
      getCatalogService: getRuntimeCatalogService,
    });
  }

  return defaultGatewayClient;
}

module.exports = {
  createGateway,
  createGatewayClient,
  createMerchantAccountValidator,
  getGateway,
  getGatewayClient,
};
