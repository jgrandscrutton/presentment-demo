'use strict';

// Create, find and cancel operations for Braintree subscriptions. Used through
// ./client.js.

const { assertReturnedSubscriptionRoute } = require('./ownership');
const {
  requireIdentifier,
  requireMerchantAccountId,
  requireOperation,
} = require('./validation');

function createSubscriptionOperations({ gateway, validateMerchantAccountId }) {
  async function createSubscription({
    merchantAccountId,
    paymentMethodToken,
    planId,
  } = {}) {
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Subscription creation'
    );
    const resolvedPaymentMethodToken = requireIdentifier(
      paymentMethodToken,
      'paymentMethodToken',
      'Subscription creation'
    );
    const resolvedPlanId = requireIdentifier(
      planId,
      'planId',
      'Subscription creation'
    );
    const create = requireOperation('subscription creation', gateway?.subscription?.create);
    const request = {
      merchantAccountId: resolvedMerchantAccountId,
      paymentMethodToken: resolvedPaymentMethodToken,
      planId: resolvedPlanId,
    };

    validateMerchantAccountId(resolvedMerchantAccountId);
    const result = await create.call(gateway.subscription, request);
    assertReturnedSubscriptionRoute(result, {
      merchantAccountId: resolvedMerchantAccountId,
      requireSubscription: result?.success === true,
    });
    return result;
  }

  async function findSubscription({ subscriptionId, merchantAccountId } = {}) {
    const resolvedSubscriptionId = requireIdentifier(
      subscriptionId,
      'subscriptionId',
      'Subscription lookup'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Subscription lookup'
    );
    const find = requireOperation('subscription lookup', gateway?.subscription?.find);

    validateMerchantAccountId(resolvedMerchantAccountId);
    const subscription = await find.call(gateway.subscription, resolvedSubscriptionId);
    assertReturnedSubscriptionRoute(subscription, {
      subscriptionId: resolvedSubscriptionId,
      merchantAccountId: resolvedMerchantAccountId,
      requireSubscription: true,
    });
    return subscription;
  }

  async function cancelSubscription({ subscriptionId, merchantAccountId } = {}) {
    const resolvedSubscriptionId = requireIdentifier(
      subscriptionId,
      'subscriptionId',
      'Subscription cancellation'
    );
    const resolvedMerchantAccountId = requireMerchantAccountId(
      merchantAccountId,
      'Subscription cancellation'
    );
    const cancel = requireOperation(
      'subscription cancellation',
      gateway?.subscription?.cancel
    );

    validateMerchantAccountId(resolvedMerchantAccountId);
    const result = await cancel.call(gateway.subscription, resolvedSubscriptionId);
    assertReturnedSubscriptionRoute(result, {
      subscriptionId: resolvedSubscriptionId,
      merchantAccountId: resolvedMerchantAccountId,
      requireSubscription: result?.success === true,
    });
    return result;
  }
  return {
    createSubscription,
    findSubscription,
    cancelSubscription,
  };
}

module.exports = {
  createSubscriptionOperations,
};
