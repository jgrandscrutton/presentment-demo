'use strict';

// Client tokens, payment method nonce inspection, vaulted customers and customer
// lookup. Used through ./client.js.

const { PAYMENT_METHOD_CARD, PAYMENT_METHOD_PAYPAL } = require('../payment-methods');
const {
  requireIdentifier,
  requireMerchantAccountId,
  requireOperation,
} = require('./validation');

const VAULTABLE_PAYMENT_METHODS = new Set([PAYMENT_METHOD_CARD, PAYMENT_METHOD_PAYPAL]);

// Checks the vaulted-customer inputs in the order the errors are reported.
function resolveVaultedCustomerInput({
  customerId,
  paymentMethodNonce,
  merchantAccountId,
  paymentMethod,
}) {
  const resolved = {
    customerId: requireIdentifier(customerId, 'customerId', 'Vaulted customer creation'),
    paymentMethodNonce: requireIdentifier(
      paymentMethodNonce,
      'paymentMethodNonce',
      'Vaulted customer creation'
    ),
    merchantAccountId: requireMerchantAccountId(
      merchantAccountId,
      'Vaulted customer creation'
    ),
    paymentMethod,
  };
  if (!VAULTABLE_PAYMENT_METHODS.has(paymentMethod)) {
    throw new TypeError('Vaulted customer creation supports card or paypal');
  }
  return resolved;
}

// Card vaulting verifies the card on the selected account; PayPal has no card
// verification options.
function buildVaultedCustomerRequest({
  customerId,
  paymentMethodNonce,
  merchantAccountId,
  paymentMethod,
  deviceData,
}) {
  const request = {
    id: customerId,
    paymentMethodNonce,
  };

  if (typeof deviceData === 'string' && deviceData.trim() !== '') {
    // Forwarded to Braintree only; never logged or stored by this wrapper.
    request.deviceData = deviceData.trim();
  }

  if (paymentMethod === PAYMENT_METHOD_CARD) {
    request.creditCard = {
      options: {
        verifyCard: true,
        verificationMerchantAccountId: merchantAccountId,
        makeDefault: true,
      },
    };
  }

  return request;
}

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
    paymentMethod = PAYMENT_METHOD_CARD,
    deviceData,
  } = {}) {
    const input = resolveVaultedCustomerInput({
      customerId,
      paymentMethodNonce,
      merchantAccountId,
      paymentMethod,
    });
    const create = requireOperation('customer creation', gateway?.customer?.create);
    const request = buildVaultedCustomerRequest({ ...input, deviceData });

    validateMerchantAccountId(input.merchantAccountId);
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
