// Charges for merchant-run agreements: usage recorded against a billing period, prepaid top-ups, and each scheduled charge.
// Used by agreements.js (retry), reconcile.js (the periodic tick) and billing-service.js (recordUsage and chargeAgreement).
const { createHash } = require('node:crypto');
const { nextDate } = require('../billing-schedule');
const { fail, pounds } = require('./common');

function createMerchantCharges({ gateway, store, now }) {
  // The charge is claimed under its period before the sale, so one period is never submitted twice. A decline pauses the agreement as past_due; an unknown outcome stops automatic retries for review.
  async function chargeAgreement(id, { retry = false } = {}) {
    const lock = store.lock(`agreement:${id}`);
    if (!lock) return;
    try {
      let agreement = store.get('agreement', id);
      if (!agreement || agreement.engine === 'braintree' || !['active', ...(retry ? ['past_due'] : [])].includes(agreement.status)) return;
      const billing = agreement.billing;
      const topup = billing.type === 'unscheduled';
      if (topup ? agreement.balancePence >= billing.thresholdPence : new Date(agreement.nextDue) > now()) return;
      const amountPence = billing.type === 'recurring' ? agreement.accruedPence : billing.amountPence;
      if (billing.type === 'recurring' && amountPence === 0) {
        store.update('agreement', id, agreement.owner, value => ({ ...value, nextDue: nextDate(value.nextDue, billing.frequency, value.anchorDay), period: value.period + 1 }));
        return;
      }
      const operationId = `charge:${id}:${agreement.period}`;
      if (!store.claim(operationId, retry)) return;
      agreement = store.update('agreement', id, agreement.owner, value => ({ ...value, status: 'charging' }));
      try {
        const method = store.get('method', agreement.methodId, agreement.owner);
        if (!method || method.removed) fail('The saved payment method is unavailable.');
        const result = await gateway.transaction.sale({
          amount: pounds(amountPence), merchantAccountId: agreement.merchantAccountId,
          paymentMethodToken: method.token, orderId: `ps_${createHash('sha256').update(operationId).digest('hex').slice(0, 28)}`,
          transactionSource: topup || billing.type === 'recurring' ? 'unscheduled' : billing.type === 'installments' ? 'installment' : 'recurring',
          options: { submitForSettlement: true },
        });
        if (!result.success) {
          store.finish(operationId, 'declined');
          store.update('agreement', id, agreement.owner, value => ({ ...value, status: 'past_due', lastError: 'The charge was declined. Update your payment method or retry from Billing.' }));
          return;
        }
        const payment = { id: result.transaction.id, owner: agreement.owner, agreementId: id, description: billing.name, amount: pounds(amountPence), status: result.transaction.status || 'submitted_for_settlement', createdAt: now().toISOString() };
        store.put('payment', payment.id, agreement.owner, payment);
        store.finish(operationId, 'succeeded', payment);
        store.update('agreement', id, agreement.owner, value => ({
          ...value, status: billing.cycles && value.paidCycles + 1 >= billing.cycles ? 'completed' : 'active',
          paidCycles: value.paidCycles + 1, period: value.period + 1, lastError: undefined,
          balancePence: topup ? value.balancePence + amountPence : value.balancePence,
          accruedPence: billing.type === 'recurring' ? value.accruedPence - amountPence : value.accruedPence,
          nextDue: topup ? undefined : nextDate(value.nextDue, billing.frequency, value.anchorDay),
        }));
      } catch {
        store.finish(operationId, 'review');
        store.update('agreement', id, agreement.owner, value => ({ ...value, status: 'review', lastError: 'Payment status is unknown. Check Braintree before taking further action; automatic retries are stopped.' }));
      }
    } finally { store.unlock(`agreement:${id}`, lock); }
  }

  // Usage is recorded once per event id, checked against the period limit or the prepaid balance, and then a top-up is charged if the balance fell below its threshold.
  async function recordUsage(owner, id, input) {
    const units = ['minutes', 'texts', 'dataMB'].map(name => Number(input[name] || 0));
    if (units.some(value => !Number.isInteger(value) || value < 0 || value > 100000)) fail('Usage must contain non-negative whole numbers.');
    const costPence = units[0] * 3 + units[1] * 2 + units[2];
    if (!costPence) fail('Enter some usage to record.');
    const eventId = input.eventId;
    if (typeof eventId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(eventId)) fail('A unique usage event identifier is required.');
    const key = `${id}:${eventId}`;
    if (store.get('usage', key, owner)) return;
    store.update('agreement', id, owner, value => {
      if (store.get('usage', key, owner)) return value;
      if (value.status !== 'active' || !['recurring', 'unscheduled'].includes(value.billing.type)) fail('This plan cannot accept usage right now.', 409);
      if (value.billing.type === 'recurring' && value.accruedPence + costPence > value.billing.amountPence) fail('This usage exceeds the authorised billing-period limit.');
      if (value.billing.type === 'unscheduled' && costPence > value.balancePence) fail('There is not enough prepaid credit for this usage.');
      store.put('usage', key, owner, { id: key, costPence, createdAt: now().toISOString() });
      return { ...value, balancePence: value.billing.type === 'unscheduled' ? value.balancePence - costPence : value.balancePence, accruedPence: value.billing.type === 'recurring' ? value.accruedPence + costPence : value.accruedPence };
    });
    await chargeAgreement(id);
  }

  return { chargeAgreement, recordUsage };
}

module.exports = { createMerchantCharges };
