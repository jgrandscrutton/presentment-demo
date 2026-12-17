// The checkout for one quote: checks it, claims it, charges or vaults through Braintree, and writes the receipt.
// Used by billing-service.js, which routes/storefront-payment.js (POST /pay) calls. The order matters for money: each claim is taken before the Braintree call it guards, so a repeated request cannot charge twice. billing.test.js checks the outcomes.
const { randomUUID } = require('node:crypto');
const { nextDate } = require('../billing-schedule');
const { fail } = require('./common');

function createCheckout({ gateway, store, now, merchantAccount, methods, native }) {
  const { customer, saveMethod } = methods;
  const { nativePlan, setupNative } = native;

  // localPayment: { paymentType } charges the quote's stored EUR amount for iDEAL or Bancontact; it never vaults or bills.
  async function checkout({ prepared, owner, nonce, savedMethodId, savePaymentMethod = false, billingConsent = false, email, localPayment }) {
    if (prepared.billing && billingConsent !== true) fail('Confirm the recurring billing terms before continuing.');
    if (localPayment) {
      if (prepared.billing || !prepared.localPayment) fail('Pay by bank is not available for this order.', 409);
      if (!prepared.localPayment.paymentId) fail('Start the bank payment before approving it.', 409);
      if (savedMethodId) fail('Pay by bank cannot use a saved payment method.');
    }
    const operationId = `checkout:${prepared.id}`;
    const previous = store.operation(operationId);
    if (previous?.state === 'succeeded') return previous.data;
    if (prepared.kind === 'cart' && !prepared.cartVersion) fail('Refresh your basket before checking out.', 409);
    const resourceId = prepared.kind === 'cart' ? `basket:${owner}:${prepared.cartVersion}` : undefined;
    if (resourceId) {
      const paidBasket = store.operation(resourceId);
      if (paidBasket?.state === 'succeeded') {
        const receipt = store.get('receipt', paidBasket.data.quoteId, owner);
        if (receipt) return receipt;
        fail('This basket requires review before retrying.', 409);
      }
      if (!store.claim(resourceId, true)) fail('This basket is already processing or needs review. Wait a moment, then try again.', 409);
    }
    if (!store.claim(operationId, true)) {
      if (resourceId) store.finish(resourceId, 'review');
      fail('This payment is already processing or needs review. Wait a moment, then try again.', 409);
    }
    store.put('attempt', operationId, owner, { id: operationId, owner, amount: prepared.amount, description: prepared.description, createdAt: now().toISOString(), status: 'processing' });
    let providerStarted = false;
    try {
      const currency = localPayment ? prepared.localPayment.currency : 'GBP';
      const account = await merchantAccount(currency);
      let method;
      let info;
      if (localPayment) {
        if (typeof nonce !== 'string' || !nonce.trim()) fail('Approve your bank payment before placing your order.');
        info = { type: 'LocalPayment' };
      } else if (savedMethodId) {
        method = store.get('method', savedMethodId, owner);
        if (!method || method.removed) fail('Saved payment method not found.', 404);
        if (method.type !== 'PayPalAccount') fail('Authenticate the saved card before using it.');
        info = { type: method.type };
      } else {
        if (typeof nonce !== 'string' || !nonce.trim()) fail('Approve a payment method before placing your order.');
        info = await gateway.paymentMethodNonce.find(nonce);
      }
      if (!localPayment && !['CreditCard', 'PayPalAccount', 'ApplePayCard', 'AndroidPayCard'].includes(info.type)) fail('Choose a supported payment method.');
      const requires3DS = !localPayment && (info.type === 'CreditCard' || (info.type === 'AndroidPayCard' && info.details?.isNetworkTokenized !== true));
      if (requires3DS && !info.threeDSecureInfo?.liabilityShifted) fail('Card authentication was not completed. Please try again.');
      if (prepared.billing && ['ApplePayCard', 'AndroidPayCard'].includes(info.type)) fail('Use PayPal or a card to authorise recurring payments.');
      // Local payment methods never vault, so they never save a method or start billing.
      const shouldSave = !localPayment && Boolean(prepared.billing || savePaymentMethod);
      if (shouldSave && ['ApplePayCard', 'AndroidPayCard'].includes(info.type)) fail('Use a card or PayPal to save a payment method.');
      const buyer = shouldSave ? await customer(owner, email) : undefined;
      const usesNative = prepared.billing && ['subscription', 'installments', 'hybrid'].includes(prepared.billing.type) && prepared.billing.frequency !== 'weekly' && prepared.billing.cycles !== 1;
      const plan = usesNative ? await nativePlan(prepared.billing.frequency) : undefined;
      let transaction;
      if (Number(prepared.amount) === 0) {
        if (!prepared.billing) fail('A zero-value order is not supported.');
        if (!method) {
          providerStarted = true;
          const result = await gateway.paymentMethod.create({ customerId: buyer.id, paymentMethodNonce: nonce, options: { ...(requires3DS ? { verifyCard: true, verificationMerchantAccountId: account.id } : {}) } });
          if (!result.success) { store.finish(operationId, 'declined'); fail(result.message || 'Could not save your payment method.'); }
          method = saveMethod(owner, result.paymentMethod, info.type, buyer.id);
        }
      } else {
        providerStarted = true;
        const result = await gateway.transaction.sale({
          amount: localPayment ? prepared.localPayment.amount : prepared.amount, merchantAccountId: account.id, orderId: prepared.id,
          ...(savedMethodId ? { paymentMethodToken: method.token } : { paymentMethodNonce: nonce }),
          ...(buyer ? { customerId: buyer.id } : email ? { customer: { email } } : {}),
          ...(prepared.billing && prepared.billing.type !== 'unscheduled' ? { transactionSource: prepared.billing.type === 'installments' ? 'installment_first' : 'recurring_first' } : {}),
          options: { submitForSettlement: true, ...(shouldSave && !savedMethodId ? { storeInVaultOnSuccess: true } : {}), ...(requires3DS ? { threeDSecure: { required: true } } : {}) },
        });
        if (!result.success) { store.finish(operationId, 'declined'); fail(result.message || 'Payment was declined. Choose another payment method.'); }
        transaction = result.transaction;
        // Record a successful provider response before any follow-up vault/subscription work.
        store.put('payment', transaction.id, owner, { id: transaction.id, quoteId: prepared.id, owner, amount: prepared.amount, description: prepared.description, status: transaction.status || 'submitted_for_settlement', createdAt: now().toISOString() });
        if (shouldSave && !method) method = saveMethod(owner, transaction.paypalAccount?.token || transaction.paypalAccount?.implicitlyVaultedPaymentMethodToken ? transaction.paypalAccount : transaction.creditCard, info.type, buyer.id);
      }
      let agreement;
      if (prepared.billing) {
        const createdAt = now().toISOString();
        const id = randomUUID();
        agreement = {
          id, owner, methodId: method.id, billing: prepared.billing, merchantAccountId: account.id,
          createdAt, anchorDay: now().getUTCDate(), nextDue: prepared.billing.type === 'unscheduled' ? undefined : nextDate(createdAt, prepared.billing.frequency),
          status: usesNative ? 'setup_pending' : 'active', engine: usesNative ? 'braintree' : 'merchant',
          ...(usesNative ? { nativeId: `ps_${id.replace(/-/g, '').slice(0, 30)}`, nativePlanId: plan.id } : {}),
          paidCycles: Number(prepared.amount) > 0 ? 1 : 0, period: 1, accruedPence: 0,
          balancePence: prepared.billing.type === 'unscheduled' ? prepared.billing.initialPence : 0,
          consent: { text: prepared.consentText, at: createdAt },
        };
        store.put('agreement', id, owner, agreement);
        if (usesNative) { await setupNative(agreement); agreement = store.get('agreement', id, owner); }
      }
      const receipt = {
        quoteId: prepared.id, cart: prepared.items, total: prepared.amount, transactionId: transaction?.id, isSetupOnly: !transaction, agreementId: agreement?.id, billingStatus: agreement?.status, account: prepared.account, shipping: prepared.shipping, createdAt: now().toISOString(),
        ...(localPayment ? { localPayment: { paymentType: localPayment.paymentType, amount: prepared.localPayment.amount, currency: prepared.localPayment.currency, rate: prepared.localPayment.rate } } : {}),
      };
      store.put('receipt', prepared.id, owner, receipt);
      store.finish(operationId, 'succeeded', receipt);
      return receipt;
    } catch (error) {
      if (store.operation(operationId)?.state === 'processing') store.finish(operationId, providerStarted ? 'review' : 'declined', { message: providerStarted ? 'Payment status requires review before retrying.' : 'Payment did not start.' });
      if (providerStarted && !error.status) fail('The provider response was interrupted. Wait a moment, then try again.', 502);
      throw error;
    } finally {
      const attempt = store.get('attempt', operationId, owner);
      if (attempt) store.put('attempt', operationId, owner, { ...attempt, status: store.operation(operationId)?.state || 'review' });
      if (resourceId) {
        const outcome = store.operation(operationId);
        store.finish(resourceId, outcome?.state || 'review', outcome?.state === 'succeeded' ? { quoteId: outcome.data.quoteId } : undefined);
      }
    }
  }

  return { checkout };
}

module.exports = { createCheckout };
