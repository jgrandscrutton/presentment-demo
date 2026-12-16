// The one payment store and billing service the storefront shares, built from the gateway. Used by app.js, server.js and the routes that record payments.
const { createPaymentStore } = require('../services/payment-store');
const { createBillingService } = require('../services/billing-service');
const gateway = require('./braintree');

const store = createPaymentStore();
const billing = createBillingService({ gateway, store });
module.exports = { store, billing };
