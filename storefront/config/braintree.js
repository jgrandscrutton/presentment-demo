// The storefront's Braintree gateway, built from the .env credentials. Tests that need a fake gateway replace this module in require.cache, so keep its path.
// Used by the payment runtime, the storefront payment API and the webhook route.
const braintree = require('braintree');
const { environment } = require('./braintree-environment');

module.exports = new braintree.BraintreeGateway({
  environment,
  merchantId: process.env.MERCHANT_ID,
  publicKey: process.env.PUBLIC_KEY,
  privateKey: process.env.PRIVATE_KEY,
});
