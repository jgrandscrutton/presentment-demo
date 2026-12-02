'use strict';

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
const { createTransactionOperations } = require('./transactions');
const { createVaultOperations } = require('./vault');
const { createWebhookOperations } = require('./webhooks');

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

  function validateMerchantAccountId(merchantAccountId) {
    const service = catalogService || getCatalogService();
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
  }

  const context = { gateway, validateMerchantAccountId };

  return Object.freeze({
    ...createVaultOperations(context),
    ...createTransactionOperations(context),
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
  getGateway,
  getGatewayClient,
};
