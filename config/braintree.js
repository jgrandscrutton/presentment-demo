const braintree = require('braintree');
const { environment } = require('./braintree-environment');

module.exports = new braintree.BraintreeGateway({
  environment,
  merchantId: process.env.MERCHANT_ID,
  publicKey: process.env.PUBLIC_KEY,
  privateKey: process.env.PRIVATE_KEY,
});
