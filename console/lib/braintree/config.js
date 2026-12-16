'use strict';

// Reads the Braintree Sandbox credentials from the environment and refuses any
// other environment. Used by ./client.js, ./gateway.js and the console routes that
// check the environment before a payment.

const { getMerchantId } = require('../../env');

const REQUIRED_CREDENTIALS = ['MERCHANT_ID', 'PUBLIC_KEY', 'PRIVATE_KEY'];

function assertSandboxConfiguration(environment) {
  const configured = environment.BRAINTREE_ENVIRONMENT ?? environment.environment;
  if (configured == null || configured === '') return;

  const normalized = String(configured).trim().toLowerCase();
  if (!['sandbox', 'braintree.environment.sandbox'].includes(normalized)) {
    throw new Error('This demo only supports the Braintree Sandbox environment');
  }
}

function readSandboxCredentials(environment) {
  const credentials = Object.fromEntries(REQUIRED_CREDENTIALS.map((name) => [
    name, environment[`BRAINTREE_${name}`] || environment[name],
  ]));
  const missing = REQUIRED_CREDENTIALS.filter(
    (name) => typeof credentials[name] !== 'string' || credentials[name].trim() === ''
  );

  if (missing.length > 0) {
    throw new Error(`Missing Braintree Sandbox configuration: ${missing.join(', ')}`);
  }

  return credentials;
}

module.exports = {
  assertSandboxConfiguration,
  getConfiguredMerchantId: getMerchantId,
  readSandboxCredentials,
};
