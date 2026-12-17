// Saved payment methods and the Braintree customer behind them: vaulting from a checkout, listing, reuse for a payment, and removal.
// Used by checkout.js (vaulting and reuse), billing-service.js, and personas.js through billing.saveMethod.
const { createHash } = require('node:crypto');
const { fail, isNotFound } = require('./common');

function createSavedMethods({ gateway, store }) {
  // The customer id is derived from the owner, and the record is stored before the provider call, so a retry after a lost response finds the same customer.
  async function customer(owner, email) {
    let record = store.get('customer', owner, owner);
    if (record?.ready) return record;
    record ||= { id: `ps_${owner.replace(/-/g, '').slice(0, 30)}`, owner, email };
    store.put('customer', owner, owner, record);
    try { await gateway.customer.find(record.id); }
    catch (error) {
      if (!isNotFound(error)) throw error;
      const result = await gateway.customer.create({ id: record.id, ...(email ? { email } : {}) });
      if (!result.success) fail(result.message || 'Could not create your Braintree customer.', 502);
    }
    record.ready = true;
    return store.put('customer', owner, owner, record);
  }

  // The method id is a hash of the owner and token, so the same vaulted token never produces two rows.
  function saveMethod(owner, details, type, customerId) {
    const token = details?.token || details?.implicitlyVaultedPaymentMethodToken;
    if (!token) fail('Braintree did not return a saved payment method. Wait a moment, then try again.', 502);
    const id = createHash('sha256').update(`${owner}:${token}`).digest('hex').slice(0, 24);
    return store.put('method', id, owner, { id, owner, token, type, customerId, label: type === 'PayPalAccount' ? `PayPal${details.email || details.payerEmail ? ` · ${details.email || details.payerEmail}` : ''}` : `${details.cardType || 'Card'} ··${details.last4 || 'saved'}`, removed: false });
  }

  // True when the shopper has a saved, non-removed PayPal account (made by a plan's Vault flow).
  function hasSavedPayPal(owner) {
    return store.list('method', owner).some(value => !value.removed && value.type === 'PayPalAccount');
  }

  // A saved PayPal account is reused by its id; a saved card is turned into a nonce from its vault token.
  async function savedNonce(owner, id) {
    const method = store.get('method', id, owner);
    if (!method || method.removed) fail('Saved payment method not found.', 404);
    if (method.type === 'PayPalAccount') return { savedMethodId: id, type: method.type };
    const result = await gateway.paymentMethodNonce.create(method.token);
    return { nonce: result.paymentMethodNonce.nonce, bin: result.paymentMethodNonce.details?.bin, type: method.type };
  }

  // A method still used by a live agreement cannot be removed, so no plan is left without its payment method.
  async function removeMethod(owner, id) {
    const method = store.get('method', id, owner);
    if (!method || method.removed) fail('Saved payment method not found.', 404);
    if (store.list('agreement', owner).some(value => value.methodId === id && !['cancelled', 'completed'].includes(value.status))) fail('Cancel or change the plans using this payment method first.', 409);
    await gateway.paymentMethod.delete(method.token);
    store.put('method', id, owner, { ...method, removed: true });
  }

  return { customer, saveMethod, hasSavedPayPal, savedNonce, removeMethod };
}

module.exports = { createSavedMethods };
