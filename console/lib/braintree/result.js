'use strict';

// The one entry point for what the console keeps from a Braintree response:
// summaries of the objects, route-proof checks, and dashboard links. Callers
// outside lib/braintree import from here, not from the individual modules.

const {
  buildSandboxSubscriptionUrl,
  buildSandboxTransactionUrl,
} = require('./dashboard-links');
const {
  summarizeGatewayResult,
  summarizeSubscription,
  summarizeTransaction,
  summarizeVaultResult,
} = require('./summaries');
const {
  verifyMerchantAccount,
  verifySubscriptionRoute,
  verifyVaultResult,
} = require('./route-proof');

module.exports = {
  buildSandboxSubscriptionUrl,
  buildSandboxTransactionUrl,
  summarizeGatewayResult,
  summarizeSubscription,
  summarizeTransaction,
  summarizeVaultResult,
  verifyMerchantAccount,
  verifySubscriptionRoute,
  verifyVaultResult,
};
