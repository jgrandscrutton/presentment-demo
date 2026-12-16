'use strict';

// Test-only Braintree gateway pieces shared by the storefront suites. Each suite still
// builds its own gateway stub for the calls it exercises; these are the common parts.

const gbpAccount = { id: 'gbp-sandbox', default: true, currencyIsoCode: 'GBP' };

// Preview-only gateway: enough for pages to render, never a call to Braintree or PayPal.
const previewGateway = {
  merchantAccount: { all: callback => callback(null, [gbpAccount]), find: async () => gbpAccount },
  clientToken: { generate: async () => ({ clientToken: 'test-client-token' }) },
  webhookNotification: { parse: async () => { throw new Error('Invalid signature'); } },
};

// Braintree's find calls throw this for an unknown id.
function missing() {
  throw Object.assign(new Error('Not found'), { type: 'notFoundError' });
}

module.exports = { previewGateway, missing };
