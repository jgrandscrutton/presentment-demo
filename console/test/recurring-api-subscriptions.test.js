'use strict';

// Recurring API, Braintree Subscription start, plan checks, cancellation and the Subscription failure paths. Shared setup is in support/recurring-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ACCOUNTS,
  PLANS,
  assertNoSensitiveOutput,
  createFakeCatalog,
  createFakeStore,
  createHarness,
  paypalVaultResult,
  recurringRootEvent,
  subscriptionBody,
  subscriptionResult,
} = require('./support/recurring-harness');
const { getDemoAmount } = require('../lib/money/demo-fx');

test('PayPal Model B extracts the server-only token and lets the subscription prove its route', async () => {
  const accounts = ACCOUNTS.map((candidate) => ({
    ...candidate,
    paymentMethods: ['card', 'paypal'],
  }));
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
    nonceResultFactory: () => ({
      type: 'PayPalAccount',
      details: { payerInfo: { payerId: 'payer-secret' } },
    }),
    vaultResultFactory: paypalVaultResult,
    subscriptionResultFactory(request) {
      return subscriptionResult(request, {
        subscription: {
          transactions: [{
            id: 'subscription-paypal-transaction-1',
            status: 'submitted_for_settlement',
            amount: '12.00',
            currencyIsoCode: 'USD',
            merchantAccountId: request.merchantAccountId,
            paymentInstrumentType: 'paypal_account',
          }],
        },
      });
    },
  });

  const response = await harness.start(subscriptionBody({
    paymentMethod: 'paypal',
    nonce: 'paypal-subscription-nonce',
  }));

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.request.paymentMethod, 'paypal');
  assert.equal(response.body.verification.passed, true);
  assert.deepEqual(harness.calls.subscriptionCreate, [{
    merchantAccountId: 'account-usd-recurring',
    paymentMethodToken: 'paypal-vault-token-server-only',
    planId: 'usd-monthly',
  }]);
  assertNoSensitiveOutput(response.text, [
    'paypal-subscription-nonce',
    'paypal-vault-token-server-only',
    'payer-secret',
  ]);
  assert.equal(
    harness.store.get(response.body.auditEventId).paymentMethod,
    'paypal'
  );
});

test('Model B validates plan availability and routed currency before vaulting', async (t) => {
  await t.test('no discovered plan', async () => {
    const timeline = [];
    const catalogService = createFakeCatalog({ plans: [], timeline });
    const harness = createHarness({ catalogService });
    const response = await harness.start(subscriptionBody({ planId: 'missing-plan' }));

    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'PLAN_NOT_FOUND');
    assert.doesNotMatch(response.body.error.message, /missing-plan/, 'no plan ID in the Business message');
    assert.match(response.body.error.technicalDetail, /missing-plan/, 'the plan ID travels as technical detail');
    assert.deepEqual(harness.calls.vault, []);
    assert.deepEqual(harness.calls.subscriptionCreate, []);
    assert.deepEqual(timeline, ['plan:missing-plan:USD']);
  });

  await t.test('plan discovery unavailable', async () => {
    const timeline = [];
    const catalogService = createFakeCatalog({
      planDiscoveryStatus: 'failed',
      timeline,
    });
    const harness = createHarness({ catalogService });
    const response = await harness.start(subscriptionBody());

    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, 'PLAN_CATALOG_UNAVAILABLE');
    assert.deepEqual(harness.calls.vault, []);
    assert.deepEqual(harness.calls.subscriptionCreate, []);
    assert.deepEqual(timeline, ['plan:usd-monthly:USD']);
  });

  await t.test('plan currency mismatch', async () => {
    const timeline = [];
    const catalogService = createFakeCatalog({ timeline });
    const harness = createHarness({ catalogService });
    const response = await harness.start(subscriptionBody({ planId: 'eur-monthly' }));

    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'PLAN_ROUTE_MISMATCH');
    assert.doesNotMatch(response.body.error.message, /eur-monthly/, 'no plan ID in the Business message');
    assert.match(response.body.error.technicalDetail, /eur-monthly/);
    assert.deepEqual(harness.calls.vault, []);
    assert.deepEqual(harness.calls.subscriptionCreate, []);
    assert.deepEqual(timeline, ['plan:eur-monthly:USD']);
  });

  await t.test('high plan price is authoritative while the comparison uses a safe demo amount', async () => {
    const timeline = [];
    const highPricePlan = {
      ...PLANS.find((plan) => plan.id === 'usd-monthly'),
      id: 'usd-high-price',
      price: '5000.00',
    };
    const catalogService = createFakeCatalog({
      plans: [highPricePlan],
      timeline,
    });
    const harness = createHarness({
      catalogService,
      subscriptionResultFactory(request) {
        return subscriptionResult(request, {
          subscription: {
            price: highPricePlan.price,
            transactions: [{
              id: 'subscription-transaction-high-price',
              status: 'submitted_for_settlement',
              amount: highPricePlan.price,
              currencyIsoCode: 'USD',
              merchantAccountId: request.merchantAccountId,
              paymentInstrumentType: 'credit_card',
            }],
          },
        });
      },
    });
    const response = await harness.start(subscriptionBody({
      planId: highPricePlan.id,
      amount: '0.01',
    }));

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.request.amount, highPricePlan.price);
    assert.equal(response.body.subscription.price, highPricePlan.price);
    assert.deepEqual(harness.calls.subscriptionCreate, [{
      merchantAccountId: 'account-usd-recurring',
      paymentMethodToken: 'vault-token-server-only',
      planId: highPricePlan.id,
    }]);
    assert.deepEqual(timeline, [`plan:${highPricePlan.id}:USD`]);
    assert.deepEqual(harness.timeline, [
      'vault:account-usd-recurring',
      `subscription:${highPricePlan.id}`,
    ]);

    const oneTime = await harness.oneTime(response.body.auditEventId);

    assert.equal(oneTime.status, 200);
    assert.equal(oneTime.body.success, true);
    assert.equal(oneTime.body.vaultUsage, 'one_time_from_vault');
    assert.equal(oneTime.body.route.account.merchantAccountId, 'account-usd-sale');
    assert.deepEqual(harness.calls.sale, [{
      merchantAccountId: 'account-usd-sale',
      amount: getDemoAmount('USD'),
      customerId: harness.calls.vault[0].customerId,
      orderId: 'demo-vault-one-time-usd-recurring-1793088000000-0123456789abcdef0123456789abcdef',
      submitForSettlement: true,
    }]);
  });

  await t.test('a zero-price plan remains usable and the comparison gets a positive demo amount', async () => {
    const zeroPricePlan = {
      ...PLANS.find((plan) => plan.id === 'usd-monthly'),
      id: 'usd-zero-price',
      price: '0.00',
    };
    const harness = createHarness({
      catalogService: createFakeCatalog({ plans: [zeroPricePlan] }),
      subscriptionResultFactory(request) {
        return subscriptionResult(request, {
          subscription: { price: zeroPricePlan.price, transactions: [] },
        });
      },
    });

    const started = await harness.start(subscriptionBody({
      planId: zeroPricePlan.id,
    }));
    const oneTime = await harness.oneTime(started.body.auditEventId);

    assert.equal(started.status, 200);
    assert.equal(started.body.request.amount, zeroPricePlan.price);
    assert.equal(oneTime.status, 200);
    assert.deepEqual(harness.calls.sale, [{
      merchantAccountId: 'account-usd-sale',
      amount: getDemoAmount('USD'),
      customerId: harness.calls.vault[0].customerId,
      orderId: 'demo-vault-one-time-usd-recurring-1793088000000-0123456789abcdef0123456789abcdef',
      submitForSettlement: true,
    }]);
  });
});

test('Model B fails closed when a returned subscription transaction has no recognizable instrument', async () => {
  const harness = createHarness({
    subscriptionResultFactory(request) {
      return subscriptionResult(request, {
        subscription: {
          transactions: [{
            id: 'subscription-transaction-unknown-instrument',
            status: 'submitted_for_settlement',
            amount: '12.00',
            currencyIsoCode: 'USD',
            merchantAccountId: request.merchantAccountId,
          }],
        },
      });
    },
  });

  const response = await harness.start(subscriptionBody());

  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'ROUTE_VERIFICATION_FAILED');
  assert.equal(response.body.verification.instrumentEvidenceAvailable, true);
  assert.equal(response.body.verification.instrumentMatched, false);
  assert.deepEqual(response.body.verification.actualPaymentMethods, [null]);
  assert.equal(response.body.retrySafe, false);
});

test('Model B creates, reads, and cancels a subscription using only persisted event authority', async () => {
  const harness = createHarness({
    nonceResultFactory: () => ({
      type: 'CreditCard',
      details: { cardType: 'Visa', lastFour: '2701' },
      threeDSecureInfo: {
        status: 'authenticate_successful',
        liabilityShiftPossible: true,
        liabilityShifted: true,
      },
    }),
  });
  const started = await harness.start(subscriptionBody());

  assert.equal(started.status, 200);
  assert.equal(started.body.success, true);
  assert.equal(started.body.recurringModel, 'braintree_subscription');
  assert.equal(started.body.transactionSource, null);
  assert.equal(started.body.scheduleOwner, 'braintree');
  assert.equal(started.body.route.account.merchantAccountId, 'account-usd-recurring');
  assert.equal(started.body.verification.passed, true);
  assert.equal(started.body.subscription.id, 'subscription-1');
  assert.equal(
    started.body.controlPanelUrl,
    'https://sandbox.braintreegateway.com/merchants/sandbox-merchant/subscriptions/subscription-1'
  );
  assert.deepEqual(harness.catalogService.calls.assertPlanForRoute, [{
    planId: 'usd-monthly',
    currency: 'USD',
  }]);
  assert.deepEqual(harness.timeline.slice(0, 3), [
    'plan:usd-monthly:USD',
    'vault:account-usd-recurring',
    'subscription:usd-monthly',
  ]);
  assert.deepEqual(harness.calls.subscriptionCreate, [{
    merchantAccountId: 'account-usd-recurring',
    paymentMethodToken: 'vault-token-server-only',
    planId: 'usd-monthly',
  }]);

  const rootEvent = harness.store.get(started.body.auditEventId);
  assert.equal(rootEvent.type, 'subscription');
  assert.equal(rootEvent.stage, 3);
  assert.equal(rootEvent.planId, 'usd-monthly');
  assert.equal(rootEvent.subscriptionId, 'subscription-1');
  assert.equal(rootEvent.resolvedMerchantAccountId, 'account-usd-recurring');
  assert.equal(rootEvent.verified, true);
  assert.equal(rootEvent.threeDSecureEvidenceScope, 'subscription_transaction');
  assert.equal(rootEvent.transactionThreeDSecureAuthenticated, false);
  assert.equal(
    rootEvent.threeDSecureVerification.evidenceScope,
    'subscription_transaction'
  );
  assert.equal(rootEvent.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(rootEvent.vaultThreeDSecureVerification.liabilityShifted, true);

  // Subscription status and cancellation are not sale operations. A valid
  // plan price outside this demo's one-time sale range must not make the
  // existing subscription unmanageable.
  harness.store.events.find((event) => event.id === rootEvent.id).amount = '5000.00';

  const status = await harness.subscriptionStatus(started.body.auditEventId);
  assert.equal(status.status, 200);
  assert.equal(status.body.success, true);
  assert.equal(status.body.subscription.id, 'subscription-1');
  assert.equal(status.body.controlPanelUrl, started.body.controlPanelUrl);
  assert.equal(
    status.body.threeDSecureVerification.evidenceScope,
    'subscription_transaction'
  );
  assert.equal(status.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(status.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(status.body.vaultThreeDSecureVerification.liabilityShifted, true);
  assert.deepEqual(harness.calls.subscriptionFind, [{
    subscriptionId: 'subscription-1',
    merchantAccountId: 'account-usd-recurring',
  }]);

  const oneTime = await harness.oneTime(started.body.auditEventId);
  assert.equal(oneTime.status, 200);
  assert.equal(
    oneTime.body.threeDSecureVerification.evidenceScope,
    'vaulted_one_time_transaction'
  );
  assert.equal(oneTime.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(oneTime.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(oneTime.body.vaultThreeDSecureVerification.liabilityShifted, true);

  const canceled = await harness.cancelSubscription(started.body.auditEventId);
  assert.equal(canceled.status, 200);
  assert.equal(canceled.body.success, true);
  assert.equal(canceled.body.subscription.status, 'Canceled');
  assert.equal(canceled.body.controlPanelUrl, started.body.controlPanelUrl);
  assert.equal(
    canceled.body.threeDSecureVerification.evidenceScope,
    'subscription_transaction'
  );
  assert.equal(canceled.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(canceled.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(canceled.body.vaultThreeDSecureVerification.liabilityShifted, true);
  assert.deepEqual(harness.calls.subscriptionCancel, [{
    subscriptionId: 'subscription-1',
    merchantAccountId: 'account-usd-recurring',
  }]);
  const action = harness.store.events.at(-1);
  assert.equal(action.type, 'subscription_action');
  assert.equal(action.action, 'cancel');
  assert.equal(action.relatedEventId, rootEvent.id);
  assert.equal(action.threeDSecureEvidenceScope, 'subscription_transaction');
  assert.equal(action.transactionThreeDSecureAuthenticated, false);
  assert.equal(action.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(action.vaultThreeDSecureVerification.liabilityShifted, true);
});

test('legacy required Model B remains manageable but cannot reuse old proof for a one-time charge', async () => {
  const accounts = ACCOUNTS.map((candidate) =>
    candidate.merchantAccountId === 'account-usd-recurring'
      ? { ...candidate, threeDSecurePolicy: 'required' }
      : candidate.merchantAccountId === 'account-usd-sale'
        ? { ...candidate, threeDSecurePolicy: 'required' }
        : candidate
  );
  const root = recurringRootEvent({
    id: 'legacy-required-subscription',
    type: 'subscription',
    recurringModel: 'braintree_subscription',
    billingCycle: null,
    transactionSource: null,
    planId: 'usd-monthly',
    subscriptionId: 'subscription-1',
    subscriptionStatus: 'Active',
    threeDSecurePolicy: 'required',
    threeDSecureStatus: 'authenticate_successful',
    liabilityShiftPossible: true,
    liabilityShifted: true,
  });
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
    store: createFakeStore({ seed: [root] }),
  });

  const status = await harness.subscriptionStatus(root.id);
  assert.equal(status.status, 200);
  assert.equal(
    status.body.threeDSecureVerification.evidenceScope,
    'subscription_transaction'
  );
  assert.equal(status.body.threeDSecureVerification.passed, false);
  assert.equal(status.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(status.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(status.body.vaultThreeDSecureVerification.liabilityShifted, null);

  const saleCount = harness.calls.sale.length;
  const oneTime = await harness.oneTime(root.id);
  assert.equal(oneTime.status, 422);
  assert.equal(
    oneTime.body.error.code,
    'THREE_D_SECURE_FRESH_AUTHENTICATION_REQUIRED'
  );
  assert.equal(harness.calls.sale.length, saleCount);

  const canceled = await harness.cancelSubscription(root.id);
  assert.equal(canceled.status, 200);
  assert.equal(canceled.body.cancellationConfirmed, true);
  assert.equal(
    canceled.body.threeDSecureVerification.evidenceScope,
    'subscription_transaction'
  );
  assert.equal(canceled.body.threeDSecureVerification.transactionAuthenticated, false);
  const action = harness.store.events.at(-1);
  assert.equal(action.threeDSecureEvidenceScope, 'subscription_transaction');
  assert.equal(action.transactionThreeDSecureAuthenticated, false);
});

test('subscription cancellation requires a canceled status before reporting success', async () => {
  const harness = createHarness({
    cancelSubscriptionResult(request) {
      return subscriptionResult({
        merchantAccountId: request.merchantAccountId,
        planId: 'usd-monthly',
      }, {
        subscription: {
          id: request.subscriptionId,
          status: 'Active',
        },
      });
    },
  });
  const started = await harness.start(subscriptionBody());
  const response = await harness.cancelSubscription(started.body.auditEventId);

  assert.equal(response.status, 502);
  assert.equal(
    response.body.error.code,
    'SUBSCRIPTION_CANCELLATION_NOT_CONFIRMED'
  );
  assert.equal(response.body.success, false);
  assert.equal(response.body.cancellationConfirmed, false);
  assert.equal(response.body.retrySafe, false);
  assert.equal(harness.store.events.at(-1).outcome, 'failed');
});

test('Model B failure diagnostics cannot echo a payment method token', async () => {
  const secret = 'model-b-token-must-never-leak';
  const harness = createHarness({
    subscriptionResultFactory() {
      return {
        success: false,
        message: `payment method token: ${secret}`,
      };
    },
  });
  const response = await harness.start(subscriptionBody());

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'BRAINTREE_SUBSCRIPTION_FAILED');
  assertNoSensitiveOutput(response.text, [secret]);
  assertNoSensitiveOutput(harness.store.events, [secret]);
});
