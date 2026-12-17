// Payments and billing agreements for the storefront: one-off checkouts, vaulted methods, recurring agreements, usage and webhooks.
// Built once by config/payment-runtime.js. Every write goes through the payment store. The work lives in services/billing/; this file wires those modules together and keeps the surface its callers use.
const { createMerchantAccounts } = require('./billing/accounts');
const { createSavedMethods } = require('./billing/methods');
const { createNativeSubscriptions } = require('./billing/native');
const { createMerchantCharges } = require('./billing/merchant-charges');
const { createAgreementActions } = require('./billing/agreements');
const { createCheckout } = require('./billing/checkout');
const { createReconciliation } = require('./billing/reconcile');
const { billingSummary } = require('./billing/summary');

function createBillingService({ gateway, store, now = () => new Date() }) {
  const { merchantAccount } = createMerchantAccounts({ gateway });
  const methods = createSavedMethods({ gateway, store });
  const native = createNativeSubscriptions({ gateway, store });
  const merchantCharges = createMerchantCharges({ gateway, store, now });
  const agreements = createAgreementActions({ gateway, store, now, native, merchantCharges });
  const { checkout } = createCheckout({ gateway, store, now, merchantAccount, methods, native });
  const { webhook, tick } = createReconciliation({ gateway, store, now, native, merchantCharges });

  return {
    merchantAccount, checkout, webhook, tick,
    chargeAgreement: merchantCharges.chargeAgreement, recordUsage: merchantCharges.recordUsage,
    cancel: agreements.cancel, changeMethod: agreements.changeMethod, retry: agreements.retry,
    summary: owner => billingSummary(store, owner),
    hasSavedPayPal: methods.hasSavedPayPal, savedNonce: methods.savedNonce, removeMethod: methods.removeMethod, saveMethod: methods.saveMethod,
  };
}

module.exports = { createBillingService };
