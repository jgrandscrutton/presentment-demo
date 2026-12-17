// Braintree-managed subscriptions: the plan a recurring agreement uses, and the setup and cancellation that Braintree confirms.
// Used by checkout.js (start), agreements.js (cancel), and reconcile.js (finishing setups that were interrupted).
const { fail, pounds, isNotFound } = require('./common');

function createNativeSubscriptions({ gateway, store }) {
  // The plan is the one set in BRAINTREE_BILLING_PLAN_ID when it matches the interval, otherwise the GBP plan for it, created once if missing.
  async function nativePlan(frequency) {
    const interval = frequency === 'yearly' ? 12 : 1;
    if (process.env.BRAINTREE_BILLING_PLAN_ID && interval === 1) {
      const plan = await gateway.plan.find(process.env.BRAINTREE_BILLING_PLAN_ID);
      if (plan.currencyIsoCode !== 'GBP' || Number(plan.billingFrequency) !== interval) fail('BRAINTREE_BILLING_PLAN_ID must match the GBP billing interval.', 503);
      return plan;
    }
    const plans = await gateway.plan.all();
    const existing = plans.find(plan => plan.currencyIsoCode === 'GBP' && Number(plan.billingFrequency) === interval);
    if (existing) return existing;
    const id = `presentment_gbp_${interval}m`;
    const result = await gateway.plan.create({ id, name: `Presentment ${interval}-month billing`, price: '1.00', billingFrequency: interval, currencyIsoCode: 'GBP' });
    if (!result.success) fail(result.message || 'Enable recurring billing in Braintree before starting this plan.', 503);
    return result.plan;
  }

  // The lock stops the request and the periodic tick from setting up the same subscription twice. The subscription id is derived from the agreement, so a lost create response is found on the next attempt rather than created again.
  async function setupNative(agreement) {
    const lock = store.lock(`setup:${agreement.id}`);
    if (!lock) return;
    try {
      const current = store.get('agreement', agreement.id);
      if (!['setup_pending', 'cancel_pending'].includes(current.status)) return;
      let subscription;
      try { subscription = await gateway.subscription.find(current.nativeId); }
      catch (error) { if (!isNotFound(error)) throw error; }
      if (!subscription && current.status === 'cancel_pending') {
        current.status = 'cancelled';
      } else if (current.status === 'cancel_pending') {
        if (!['Canceled', 'Expired'].includes(subscription.status)) {
          const result = await gateway.subscription.cancel(current.nativeId);
          if (!result.success) fail(result.message || 'Cancellation could not be confirmed.', 502);
        }
        current.status = 'cancelled';
      } else {
        if (!subscription) {
          const method = store.get('method', current.methodId, current.owner);
          const result = await gateway.subscription.create({
            id: current.nativeId, planId: current.nativePlanId, paymentMethodToken: method.token,
            merchantAccountId: current.merchantAccountId, price: pounds(current.billing.amountPence),
            firstBillingDate: current.nextDue.slice(0, 10), trialPeriod: false,
            ...(current.billing.cycles ? { numberOfBillingCycles: current.billing.cycles - 1 } : { neverExpires: true }),
            options: { doNotInheritAddOnsOrDiscounts: true },
          });
          if (!result.success) fail(result.message || 'Recurring billing setup is pending.', 502);
          subscription = result.subscription;
        }
        current.status = ['Canceled', 'Expired'].includes(subscription.status) ? subscription.status === 'Canceled' ? 'cancelled' : 'completed' : 'active';
        current.nextDue = subscription.nextBillingDate ? new Date(subscription.nextBillingDate).toISOString() : current.nextDue;
      }
      current.lastError = undefined;
      store.update('agreement', current.id, current.owner, value => ({ ...current, status: value.status === 'cancel_pending' && current.status === 'active' ? 'cancel_pending' : current.status }));
    } catch {
      store.update('agreement', agreement.id, agreement.owner, value => ({ ...value, lastError: 'Braintree has not confirmed the subscription change. It will be reconciled automatically; your initial payment will not be repeated.' }));
    } finally { store.unlock(`setup:${agreement.id}`, lock); }
  }

  return { nativePlan, setupNative };
}

module.exports = { createNativeSubscriptions };
