'use strict';

// Client tokens, payment method nonce inspection, vaulted customers and customer
// lookup. Used through ./client.js.

const {
  requireIdentifier,
  requireMerchantAccountId,
  requireOperation,
} = require('./validation');

function createVaultOperations({ gateway, validateMerchantAccountId }) {
  async function generateClientToken({ merchantAccountId } = {}) {
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Client-token generation'
    );
    validateMerchantAccountId(resolvedMerchantAccountId);
    const response = await gateway.clientToken.generate({
      merchantAccountId: resolvedMerchantAccountId,
    });

    if (typeof response?.clientToken !== 'string' || response.clientToken === '') {
      throw new Error('Braintree did not return a client token');
    }

    return response.clientToken;
  }

  async function inspectPaymentMethodNonce({ paymentMethodNonce } = {}) {
    const resolvedPaymentMethodNonce = requireIdentifier(
      paymentMethodNonce,
      'paymentMethodNonce',
      'Payment method nonce inspection'
    );
    const find = requireOperation(
      'payment method nonce inspection',
      gateway?.paymentMethodNonce?.find
    );

    return find.call(gateway.paymentMethodNonce, resolvedPaymentMethodNonce);
  }

  async function createVaultedCustomer({
    customerId,
    paymentMethodNonce,
    merchantAccountId,
    paymentMethod = 'card',
    deviceData,
  } = {}) {
    const resolvedCustomerId = requireIdentifier(
      customerId,
      'customerId',
      'Vaulted customer creation'
    );
    const resolvedPaymentMethodNonce = requireIdentifier(
      paymentMethodNonce,
      'paymentMethodNonce',
      'Vaulted customer creation'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Vaulted customer creation'
    );
    if (paymentMethod !== 'card' && paymentMethod !== 'paypal') {
      throw new TypeError('Vaulted customer creation supports card or paypal');
    }
    const create = requireOperation('customer creation', gateway?.customer?.create);
    const request = {
      id: resolvedCustomerId,
      paymentMethodNonce: resolvedPaymentMethodNonce,
    };

    if (typeof deviceData === 'string' && deviceData.trim() !== '') {
      // Forwarded to Braintree only; never logged or stored by this wrapper.
      request.deviceData = deviceData.trim();
    }

    if (paymentMethod === 'card') {
      request.creditCard = {
        options: {
          verifyCard: true,
          verificationMerchantAccountId: resolvedMerchantAccountId,
          makeDefault: true,
        },
      };
    }

    validateMerchantAccountId(resolvedMerchantAccountId);
    return create.call(gateway.customer, request);
  }

  async function findCustomer({ customerId, merchantAccountId } = {}) {
    const resolvedCustomerId = requireIdentifier(
      customerId,
      'customerId',
      'Customer lookup'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Customer lookup'
    );
    const find = requireOperation('customer lookup', gateway?.customer?.find);

    validateMerchantAccountId(resolvedMerchantAccountId);
    return find.call(gateway.customer, resolvedCustomerId);
  }
  return {
    generateClientToken,
    inspectPaymentMethodNonce,
    createVaultedCustomer,
    findCustomer,
  };
}

module.exports = {
  createVaultOperations,
};
