// Keeps stored agreements in step with Braintree: the periodic tick that finishes interrupted work, and the signed webhook notifications.
// Used by billing-service.js. server.js runs tick at start-up and on an interval; routes/webhooks.js calls webhook.
function createReconciliation({ gateway, store, now, native, merchantCharges }) {
  // One tick at a time, so an interval never overlaps a tick that is still running.
  let running = false;

  // Applies a Braintree subscription notification to its agreement and adds its sale transactions to the payment history. It never charges.
  async function webhook(notification) {
    if (notification.subscription) {
      const subscription = notification.subscription;
      const agreement = store.list('agreement').find(value => value.nativeId === subscription.id);
      if (agreement) {
        const statuses = { Active: 'active', Pending: 'active', 'Past Due': 'past_due', Canceled: 'cancelled', Expired: 'completed' };
        store.update('agreement', agreement.id, agreement.owner, value => ({ ...value, status: ['cancelled', 'cancel_pending', 'completed'].includes(value.status) && !['Canceled', 'Expired'].includes(subscription.status) ? value.status : statuses[subscription.status] || value.status, nextDue: subscription.nextBillingDate ? new Date(subscription.nextBillingDate).toISOString() : value.nextDue }));
        for (const transaction of subscription.transactions || []) {
          if (transaction.type && transaction.type !== 'sale') continue;
          store.put('payment', transaction.id, agreement.owner, { id: transaction.id, agreementId: agreement.id, owner: agreement.owner, description: agreement.billing.name, amount: transaction.amount, status: transaction.status, createdAt: new Date(transaction.createdAt || now()).toISOString() });
        }
      }
    }
    const revoked = notification.revokedPaymentMethodMetadata?.token;
    if (revoked) for (const method of store.list('method').filter(value => value.token === revoked)) {
      store.put('method', method.id, method.owner, { ...method, removed: true });
      for (const agreement of store.list('agreement', method.owner).filter(value => value.methodId === method.id && !['completed', 'cancelled'].includes(value.status))) store.put('agreement', agreement.id, method.owner, { ...agreement, status: 'payment_method_revoked' });
    }
  }

  // Finishes what an interrupted request left behind: stale attempts, unfinished native setups and cancellations, merchant charges that are due, and Braintree agreements whose status is read back.
  async function tick() {
    if (running) return;
    running = true;
    try {
      for (const attempt of store.list('attempt').filter(value => value.status === 'processing' && now().getTime() - new Date(value.createdAt).getTime() > 120000)) {
        if (store.operation(attempt.id)?.state === 'processing') {
          store.finish(attempt.id, 'review');
          store.put('attempt', attempt.id, attempt.owner, { ...attempt, status: 'review' });
        }
      }
      for (const agreement of store.list('agreement')) {
        if (['setup_pending', 'cancel_pending'].includes(agreement.status)) await native.setupNative(agreement);
        else if (agreement.status === 'active' && agreement.engine === 'merchant') await merchantCharges.chargeAgreement(agreement.id);
        else if (agreement.engine === 'braintree' && ['active', 'past_due'].includes(agreement.status)) {
          try { await webhook({ subscription: await gateway.subscription.find(agreement.nativeId) }); }
          catch { /* Signed webhooks and the next poll can reconcile a transient read failure. */ }
        }
        else if (agreement.status === 'charging') {
          const lock = store.lock(`agreement:${agreement.id}`);
          if (lock) {
            store.update('agreement', agreement.id, agreement.owner, value => ({ ...value, status: 'review', lastError: 'Billing was interrupted. Check Braintree before retrying; automatic charges are paused.' }));
            store.unlock(`agreement:${agreement.id}`, lock);
          }
        }
      }
    } finally { running = false; }
  }

  return { webhook, tick };
}

module.exports = { createReconciliation };
