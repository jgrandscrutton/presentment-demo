// What a shopper does to one agreement from the billing page: cancel it, change its saved method, or retry a declined payment.
// Used by billing-service.js, which the billing API (routes/billing.js) calls.
const { fail } = require('./common');

function createAgreementActions({ gateway, store, now, native, merchantCharges }) {
  async function cancel(owner, id) {
    const agreement = store.get('agreement', id, owner);
    if (!agreement) fail('Billing agreement not found.', 404);
    if (['cancelled', 'completed'].includes(agreement.status)) return;
    const lock = store.lock(`agreement:${id}`);
    if (!lock) fail('A billing operation is in progress. Try again shortly.', 409);
    try {
      if (agreement.status === 'charging') fail('A payment is processing. Wait for its result before cancelling.', 409);
      store.update('agreement', id, owner, value => ({ ...value, status: agreement.engine === 'braintree' ? 'cancel_pending' : 'cancelled' }));
      if (agreement.engine === 'braintree') await native.setupNative(store.get('agreement', id, owner));
    } finally { store.unlock(`agreement:${id}`, lock); }
  }

  async function changeMethod(owner, id, methodId) {
    const agreement = store.get('agreement', id, owner);
    const method = store.get('method', methodId, owner);
    if (!agreement || !method || method.removed) fail('Plan or saved payment method not found.', 404);
    if (['cancelled', 'completed', 'cancel_pending'].includes(agreement.status)) fail('This plan has ended.', 409);
    const lock = store.lock(`agreement:${id}`);
    if (!lock) fail('A payment is processing. Try again shortly.', 409);
    try {
      if (agreement.engine === 'braintree') {
        const result = await gateway.subscription.update(agreement.nativeId, { paymentMethodToken: method.token });
        if (!result.success) fail(result.message || 'Could not update the subscription.', 502);
      }
      store.update('agreement', id, owner, value => ({ ...value, methodId }));
    } finally { store.unlock(`agreement:${id}`, lock); }
  }

  // Only a payment Braintree has confirmed as declined can be retried. A merchant agreement is charged again through its own charge path; a Braintree one is retried at Braintree.
  async function retry(owner, id) {
    const agreement = store.get('agreement', id, owner);
    if (!agreement) fail('Plan not found.', 404);
    if (agreement.status !== 'past_due') fail('Only a confirmed declined payment can be retried.', 409);
    if (agreement.engine === 'merchant') return merchantCharges.chargeAgreement(id, { retry: true });
    const lock = store.lock(`agreement:${id}`);
    if (!lock) fail('A billing operation is already processing.', 409);
    try {
      if (store.get('agreement', id, owner).status !== 'past_due') return;
      store.update('agreement', id, owner, value => ({ ...value, status: 'charging' }));
      const result = await gateway.subscription.retryCharge(agreement.nativeId, undefined, true);
      if (!result.success) { store.update('agreement', id, owner, value => ({ ...value, status: 'past_due' })); fail(result.message || 'Payment was declined.'); }
      const transaction = result.transaction;
      store.put('payment', transaction.id, owner, { id: transaction.id, owner, agreementId: id, amount: transaction.amount, description: agreement.billing.name, status: transaction.status, createdAt: now().toISOString() });
      store.update('agreement', id, owner, value => ({ ...value, status: 'active', lastError: undefined }));
    } catch (error) {
      if (store.get('agreement', id, owner).status === 'charging') store.update('agreement', id, owner, value => ({ ...value, status: 'review', lastError: 'Check Braintree before retrying this payment.' }));
      throw error;
    } finally { store.unlock(`agreement:${id}`, lock); }
  }

  return { cancel, changeMethod, retry };
}

module.exports = { createAgreementActions };
