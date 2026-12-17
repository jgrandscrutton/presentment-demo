// The one payment store and billing service the storefront shares, built from the gateway. Used by app.js, which hands them to the storefront routers, and by the persona tests.
const { createPaymentStore } = require('../services/payment-store');
const { createBillingService } = require('../services/billing-service');
const gateway = require('./braintree');

const store = createPaymentStore();
const billing = createBillingService({ gateway, store });
module.exports = { store, billing };
