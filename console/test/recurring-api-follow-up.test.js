'use strict';

// Recurring API, follow-up actions: trusted roots, rejected browser authority and legacy events. Shared setup is in support/recurring-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ACCOUNTS,
  assertNoSensitiveOutput,
  createFakeCatalog,
  createFakeStore,
  createHarness,
  merchantManagedBody,
  paypalVaultResult,
  recurringRootEvent,
  saleResult,
  subscriptionBody,
} = require('./support/recurring-harness');

test('follow-up actions reject browser-supplied authority before any gateway call', async () => {
  const harness = createHarness();
  const started = await harness.start(merchantManagedBody());
  const saleCount = harness.calls.sale.length;
  const hostile = {
    merchantAccountId: 'attacker-account',
    customerId: 'attacker-customer',
    amount: '999.00',
    transactionSource: 'recurring_first',
    paymentMethodToken: 'attacker-token',
  };

  const next = await harness.nextCycle(started.body.auditEventId, hostile);
  assert.equal(next.status, 400);
  assert.equal(next.body.error.code, 'UNEXPECTED_RECURRING_ACTION_INPUT');
  assert.equal(harness.calls.sale.length, saleCount);
  assertNoSensitiveOutput(next.text, ['attacker-token']);

  const oneTime = await harness.oneTime(started.body.auditEventId, hostile);
  assert.equal(oneTime.status, 400);
  assert.equal(oneTime.body.error.code, 'UNEXPECTED_RECURRING_ACTION_INPUT');
  assert.equal(harness.calls.sale.length, saleCount);
  assertNoSensitiveOutput(oneTime.text, ['attacker-token']);
});

test('recurring start rejects browser-supplied account, customer, token, and transaction-source authority', async () => {
  const harness = createHarness();
  const response = await harness.start(merchantManagedBody({
    merchantAccountId: 'attacker-account',
    customerId: 'attacker-customer',
    paymentMethodToken: 'attacker-token',
    transactionSource: 'recurring',
    threeDSecurePolicy: 'optional',
    liabilityShifted: true,
  }));

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_RECURRING_INPUT');
  assert.deepEqual(harness.calls.vault, []);
  assert.deepEqual(harness.calls.sale, []);
  assert.deepEqual(harness.calls.subscriptionCreate, []);
  assertNoSensitiveOutput(response.text, ['attacker-token']);
});

test('subscription cancellation rejects browser-supplied subscription, account, or token authority', async () => {
  const harness = createHarness();
  const started = await harness.start(subscriptionBody());
  const response = await harness.cancelSubscription(started.body.auditEventId, {
    subscriptionId: 'attacker-subscription',
    merchantAccountId: 'attacker-account',
    paymentMethodToken: 'attacker-token',
  });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'UNEXPECTED_RECURRING_ACTION_INPUT');
  assert.deepEqual(harness.calls.subscriptionCancel, []);
  assertNoSensitiveOutput(response.text, ['attacker-token']);
});

test('legacy Model A proof is reconstructed as setup evidence, never transaction authentication', async () => {
  const accounts = ACCOUNTS.map((candidate) =>
    candidate.merchantAccountId === 'account-usd-recurring'
      ? { ...candidate, threeDSecurePolicy: 'required' }
      : candidate
  );
  const root = recurringRootEvent({
    threeDSecurePolicy: 'required',
    threeDSecureStatus: 'authenticate_successful',
    liabilityShiftPossible: true,
    liabilityShifted: true,
  });
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
    store: createFakeStore({ seed: [root] }),
  });

  const response = await harness.nextCycle(root.id);

  assert.equal(response.status, 200);
  assert.equal(response.body.threeDSecureVerification.passed, true);
  assert.equal(response.body.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(response.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  const event = harness.store.events.at(-1);
  assert.equal(event.threeDSecureEvidenceScope, 'vault_setup');
  assert.equal(event.transactionThreeDSecureAuthenticated, false);
});

test('historical gateway and non-root events are rejected before recurring follow-up calls', async (t) => {
  const cases = [
    {
      name: 'historical gateway',
      event: recurringRootEvent({ gatewayMerchantId: 'old-sandbox-merchant' }),
      code: 'HISTORICAL_GATEWAY_READ_ONLY',
    },
    {
      name: 'wrong event type',
      event: recurringRootEvent({ type: 'route_resolution' }),
      code: 'ROOT_RECURRING_EVENT_REQUIRED',
    },
    {
      name: 'unverified route',
      event: recurringRootEvent({ verified: false }),
      code: 'UNVERIFIED_ROUTE_READ_ONLY',
    },
  ];

  for (const fixture of cases) {
    await t.test(fixture.name, async () => {
      const store = createFakeStore({ seed: [fixture.event] });
      const harness = createHarness({ store });
      const response = await harness.nextCycle(fixture.event.id);

      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, fixture.code);
      assert.equal(response.body.retrySafe, true);
      assert.deepEqual(harness.calls.sale, []);
    });
  }
});

test('a one-time charge on a saved PayPal account runs only with device data, and only that field is accepted', async () => {
  const deviceData = 'device-data-one-time-fixture';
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
  const eventId = started.body.auditEventId;

  const saleCount = harness.calls.sale.length;
  const extraField = await harness.oneTime(eventId, { deviceData, amount: '1.00' });
  assert.equal(extraField.status, 400);
  assert.equal(extraField.body.error.code, 'UNEXPECTED_RECURRING_ACTION_INPUT');
  assert.equal(harness.calls.sale.length, saleCount);

  const malformed = await harness.oneTime(eventId, { deviceData: 12345 });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.code, 'INVALID_DEVICE_DATA');
  assert.equal(harness.calls.sale.length, saleCount);

  const charged = await harness.oneTime(eventId, { deviceData });
  assert.equal(charged.status, 200);
  assert.equal(charged.body.success, true);
  assert.equal(harness.calls.sale.length, saleCount + 1);
  const oneTimeSale = harness.calls.sale.at(-1);
  assert.equal(oneTimeSale.deviceData, deviceData);
  assert.equal(oneTimeSale.customerId, harness.calls.vault[0].customerId);
  assertNoSensitiveOutput(charged.text, [deviceData]);
  assert.doesNotMatch(JSON.stringify(harness.store.events), /device-data-one-time-fixture/);
});
