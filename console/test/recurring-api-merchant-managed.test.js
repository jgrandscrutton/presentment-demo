'use strict';

// Recurring API, merchant-managed start: vaulting, the first cycle and the device-data boundary. Shared setup is in support/recurring-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ACCOUNTS,
  assertNoSensitiveOutput,
  createFakeCatalog,
  createHarness,
  merchantManagedBody,
  paypalVaultResult,
  saleResult,
  vaultResult,
} = require('./support/recurring-harness');

test('Model A verifies one vault, sends recurring_first, then reuses the customer for recurring and a separately routed one-time charge', async () => {
  const harness = createHarness();
  const started = await harness.start(merchantManagedBody());

  assert.equal(started.status, 200);
  assert.equal(started.body.success, true);
  assert.equal(started.body.recurringModel, 'merchant_managed');
  assert.equal(started.body.transactionSource, 'recurring_first');
  assert.equal(started.body.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(started.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(
    started.body.vaultThreeDSecureVerification.evidenceScope,
    'vault_setup'
  );
  assert.equal(started.body.route.account.merchantAccountId, 'account-usd-recurring');
  assert.equal(started.body.verification.passed, true);
  assert.match(started.body.auditEventId, /^event-/);
  assert.equal(harness.calls.vault.length, 1);
  assert.equal(harness.calls.vault[0].merchantAccountId, 'account-usd-recurring');
  assert.equal(harness.calls.vault[0].paymentMethodNonce, 'fake-stage3-nonce');
  assert.match(harness.calls.vault[0].customerId, /^demo-/);
  assert.ok(harness.calls.vault[0].customerId.length <= 36);
  assert.equal(harness.calls.sale.length, 1);
  assert.equal(harness.calls.sale[0].merchantAccountId, 'account-usd-recurring');
  assert.equal(harness.calls.sale[0].amount, '12.00');
  assert.equal(harness.calls.sale[0].customerId, harness.calls.vault[0].customerId);
  assert.equal(harness.calls.sale[0].submitForSettlement, true);
  assert.equal(harness.calls.sale[0].transactionSource, 'recurring_first');
  assert.equal(Object.hasOwn(harness.calls.sale[0], 'paymentMethodNonce'), false);
  assert.equal(Object.hasOwn(harness.calls.sale[0], 'paymentMethodToken'), false);

  const rootEvent = harness.store.get(started.body.auditEventId);
  assert.equal(rootEvent.type, 'transaction');
  assert.equal(rootEvent.stage, 3);
  assert.equal(rootEvent.customerId, harness.calls.vault[0].customerId);
  assert.equal(rootEvent.recurringModel, 'merchant_managed');
  assert.equal(rootEvent.billingCycle, 'first');
  assert.equal(rootEvent.transactionSource, 'recurring_first');
  assert.equal(rootEvent.verified, true);
  assert.equal(rootEvent.threeDSecureEvidenceScope, 'vault_setup');
  assert.equal(rootEvent.transactionThreeDSecureAuthenticated, false);
  assert.equal(rootEvent.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(rootEvent.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');

  const next = await harness.nextCycle(started.body.auditEventId);
  assert.equal(next.status, 200);
  assert.equal(next.body.success, true);
  assert.equal(next.body.transactionSource, 'recurring');
  assert.equal(next.body.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(next.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(next.body.route.account.merchantAccountId, 'account-usd-recurring');
  assert.equal(harness.calls.sale[1].merchantAccountId, 'account-usd-recurring');
  assert.equal(harness.calls.sale[1].amount, '12.00');
  assert.equal(harness.calls.sale[1].customerId, harness.calls.vault[0].customerId);
  assert.equal(harness.calls.sale[1].submitForSettlement, true);
  assert.equal(harness.calls.sale[1].transactionSource, 'recurring');
  assert.equal(Object.hasOwn(harness.calls.sale[1], 'paymentMethodNonce'), false);
  assert.equal(Object.hasOwn(harness.calls.sale[1], 'paymentMethodToken'), false);

  const oneTime = await harness.oneTime(started.body.auditEventId);
  assert.equal(oneTime.status, 200);
  assert.equal(oneTime.body.success, true);
  assert.equal(oneTime.body.transactionSource, null);
  assert.equal(oneTime.body.vaultUsage, 'one_time_from_vault');
  assert.equal(
    oneTime.body.threeDSecureVerification.evidenceScope,
    'vaulted_one_time_transaction'
  );
  assert.equal(oneTime.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(oneTime.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(oneTime.body.route.account.merchantAccountId, 'account-usd-sale');
  assert.equal(harness.calls.sale[2].merchantAccountId, 'account-usd-sale');
  assert.equal(harness.calls.sale[2].amount, '12.00');
  assert.equal(harness.calls.sale[2].customerId, harness.calls.vault[0].customerId);
  assert.equal(harness.calls.sale[2].submitForSettlement, true);
  assert.equal(Object.hasOwn(harness.calls.sale[2], 'transactionSource'), false);
  assert.equal(Object.hasOwn(harness.calls.sale[2], 'paymentMethodNonce'), false);
  assert.equal(Object.hasOwn(harness.calls.sale[2], 'paymentMethodToken'), false);
  const oneTimeEvent = harness.store.get(oneTime.body.auditEventId);
  assert.equal(
    oneTimeEvent.threeDSecureEvidenceScope,
    'vaulted_one_time_transaction'
  );
  assert.equal(oneTimeEvent.transactionThreeDSecureAuthenticated, false);
  assert.equal(oneTimeEvent.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
});

test('PayPal Model A vaults without card proof, verifies billing route, and blocks the device-data-free one-time action', async () => {
  const accounts = ACCOUNTS.map((candidate) => ({
    ...candidate,
    paymentMethods: ['card', 'paypal'],
  }));
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
    nonceResultFactory: () => ({
      type: 'PayPalAccount',
      details: { payerInfo: { email: 'buyer@example.test' } },
    }),
    vaultResultFactory: paypalVaultResult,
    saleResultFactory(request) {
      return saleResult(request, {
        transaction: { paymentInstrumentType: 'paypal_account' },
      });
    },
  });

  const started = await harness.start(merchantManagedBody({
    paymentMethod: 'paypal',
    nonce: 'paypal-recurring-nonce',
  }));

  assert.equal(started.status, 200);
  assert.equal(started.body.success, true);
  assert.equal(started.body.request.paymentMethod, 'paypal');
  assert.equal(started.body.vaultVerification.passed, true);
  assert.equal(started.body.vaultVerification.routeEvidence, 'deferred_to_billing');
  assert.equal(started.body.vaultVerification.actualMerchantAccountId, null);
  assert.equal(started.body.verification.passed, true);
  assert.equal(started.body.verification.actualPaymentMethod, 'paypal');
  assert.deepEqual(harness.calls.nonceInspection, [{
    paymentMethodNonce: 'paypal-recurring-nonce',
  }]);
  assert.equal(harness.calls.vault[0].paymentMethod, 'paypal');
  assert.equal(harness.calls.vault[0].merchantAccountId, 'account-usd-recurring');
  assertNoSensitiveOutput(started.text, [
    'paypal-recurring-nonce',
    'paypal-vault-token-server-only',
    'buyer@example.test',
    'payer-secret',
    'billing-agreement-secret',
  ]);

  const root = harness.store.get(started.body.auditEventId);
  assert.equal(root.paymentMethod, 'paypal');
  assert.equal(root.paymentMethodType, 'paypal_account');
  const vaultEvent = harness.store.get(root.vaultEventId);
  assert.equal(vaultEvent.paymentMethodVerified, true);
  assert.equal(vaultEvent.verified, false);
  assert.equal(vaultEvent.responseMerchantAccountId, null);

  const next = await harness.nextCycle(started.body.auditEventId);
  assert.equal(next.status, 200);
  assert.equal(next.body.paymentMethod, 'paypal');
  assert.equal(next.body.verification.instrumentMatched, true);

  const saleCount = harness.calls.sale.length;
  const oneTime = await harness.oneTime(started.body.auditEventId);
  assert.equal(oneTime.status, 422);
  assert.equal(oneTime.body.error.code, 'PAYPAL_VAULT_ONE_TIME_UNSUPPORTED');
  assert.equal(oneTime.body.retrySafe, true);
  assert.equal(harness.calls.sale.length, saleCount);
});

test('recurring PayPal capability and nonce type are enforced before vault mutation', async (t) => {
  await t.test('policy-unavailable method', async () => {
    const harness = createHarness();
    const response = await harness.start(merchantManagedBody({
      paymentMethod: 'paypal',
      nonce: 'paypal-nonce',
    }));

    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'PAYMENT_METHOD_UNAVAILABLE');
    assert.deepEqual(harness.calls.nonceInspection, []);
    assert.deepEqual(harness.calls.vault, []);
  });

  await t.test('declared PayPal with card nonce', async () => {
    const accounts = ACCOUNTS.map((candidate) => ({
      ...candidate,
      paymentMethods: ['card', 'paypal'],
    }));
    const harness = createHarness({
      catalogService: createFakeCatalog({ accounts }),
    });
    const response = await harness.start(merchantManagedBody({
      paymentMethod: 'paypal',
      nonce: 'spoofed-card-nonce',
    }));

    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'PAYMENT_METHOD_MISMATCH');
    assert.equal(response.body.retrySafe, true);
    assert.deepEqual(harness.calls.vault, []);
    assert.deepEqual(harness.calls.sale, []);
    assertNoSensitiveOutput(response.text, ['spoofed-card-nonce']);
  });

  await t.test('ambiguous nonce metadata', async () => {
    const accounts = ACCOUNTS.map((candidate) => ({
      ...candidate,
      paymentMethods: ['card', 'paypal'],
    }));
    const harness = createHarness({
      catalogService: createFakeCatalog({ accounts }),
      nonceResultFactory: () => ({
        type: 'PayPalAccount',
        details: { cardType: 'Visa', payerInfo: {} },
      }),
    });
    const response = await harness.start(merchantManagedBody({
      paymentMethod: 'paypal',
      nonce: 'ambiguous-nonce',
    }));

    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'PAYMENT_METHOD_TYPE_UNVERIFIED');
    assert.deepEqual(harness.calls.vault, []);
  });
});

test('a vault verification mismatch stops before any billing operation and is unsafe to retry blindly', async () => {
  const harness = createHarness({
    vaultResultFactory(request) {
      return vaultResult(request, {
        verification: {
          status: 'verified',
          merchantAccountId: 'account-usd-sale',
          currencyIsoCode: 'EUR',
        },
      });
    },
  });
  const response = await harness.start(merchantManagedBody());

  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'ROUTE_VERIFICATION_FAILED');
  assert.equal(response.body.verification.passed, false);
  assert.equal(response.body.verification.actualMerchantAccountId, 'account-usd-sale');
  assert.equal(response.body.verification.actualCurrency, 'EUR');
  assert.equal(response.body.retrySafe, false);
  assert.equal(harness.calls.vault.length, 1);
  assert.deepEqual(harness.calls.sale, []);
  assert.deepEqual(harness.calls.subscriptionCreate, []);
  const vaultEvent = harness.store.events.find((event) => event.type === 'vault');
  assert.equal(vaultEvent.verified, false);
});

test('device data reaches the PayPal vault and first sale, and never the audit trail or response', async () => {
  const deviceData = 'device-data-recurring-fixture';
  const accounts = ACCOUNTS.map((candidate) => ({
    ...candidate,
    paymentMethods: ['card', 'paypal'],
  }));
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
    nonceResultFactory: () => ({
      type: 'PayPalAccount',
      details: { payerInfo: { email: 'buyer@example.test' } },
    }),
    vaultResultFactory: paypalVaultResult,
    saleResultFactory(request) {
      return saleResult(request, {
        transaction: { paymentInstrumentType: 'paypal_account' },
      });
    },
  });

  const started = await harness.start(merchantManagedBody({
    paymentMethod: 'paypal',
    nonce: 'paypal-recurring-nonce',
    deviceData,
  }));

  assert.equal(started.status, 200);
  assert.equal(harness.calls.vault[0].deviceData, deviceData);
  assert.equal(harness.calls.sale[0].deviceData, deviceData);
  assertNoSensitiveOutput(started.text, [deviceData]);
  assert.doesNotMatch(JSON.stringify(harness.store.events), /device-data-recurring-fixture/);
});

test('the merchant-run first charge carries "How this payment ran" and stays free of raw tokens', async () => {
  const harness = createHarness();
  const started = await harness.start(merchantManagedBody());

  assert.equal(started.status, 200);
  assert.equal(started.body.transactionSource, 'recurring_first');
  const steps = started.body.narration.steps;
  assert.equal(steps.find((entry) => entry.key === 'answer').kind, 'success');
  assert.equal(steps.find((entry) => entry.key === 'answer').business, 'Approved.');
  assert.equal(steps.find((entry) => entry.key === 'details').business, 'Payment details received.');
  assert.doesNotMatch(JSON.stringify(steps), /recurring\/start/);
  assert.equal(steps.some((entry) => entry.kind === 'success' && /subscription/i.test(entry.business)), false);
  assertNoSensitiveOutput(started.body.narration);
});
