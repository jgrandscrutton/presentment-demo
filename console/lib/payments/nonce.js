'use strict';

// Proves which payment method a one-use nonce holds, before any sale or vault
// call. Used by one-time-payment and the recurring start.

const { paymentMethodFromNonce } = require('../payment-methods');

// Inspects a one-use nonce and proves its payment method. Each caller supplies
// the problem factories, so the codes, messages and details stay route-specific.
// Every failure is thrown. A problem is returned, not sent, so the route decides
// how to answer.
async function inspectNonceMethod({
  inspect,
  expectedPaymentMethod,
  onInspectionError,
  onUnverified,
  onMismatch,
}) {
  let inspected;
  try {
    inspected = await inspect();
  } catch (error) {
    throw onInspectionError(error);
  }
  const actualPaymentMethod = paymentMethodFromNonce(inspected);
  if (!actualPaymentMethod) throw onUnverified();
  if (actualPaymentMethod !== expectedPaymentMethod) throw onMismatch(actualPaymentMethod);
  return inspected;
}

module.exports = {
  inspectNonceMethod,
};
