const braintree = require('braintree');

// The storefront gateway is Sandbox only (config/braintree.js reads this value).
const environment = braintree.Environment.Sandbox;

// buyer-country is a PayPal test parameter. Pages send it to the browser only for a Sandbox gateway, never otherwise.
function buyerCountryFor(gatewayEnvironment) {
  return gatewayEnvironment === braintree.Environment.Sandbox ? 'GB' : undefined;
}

module.exports = { environment, buyerCountryFor };
