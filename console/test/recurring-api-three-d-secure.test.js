'use strict';

// Recurring API, 3D Secure gates for vaulting, subscriptions and vaulted sales. Shared setup is in support/recurring-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ACCOUNTS,
  assertNoSensitiveOutput,
  createFakeCatalog,
  createFakeStore,
  createHarness,
  merchantManagedBody,
  recurringRootEvent,
  subscriptionBody,
} = require('./support/recurring-harness');

test('required recurring 3D Secure blocks unverified card nonces before vaulting', async () => {
  const accounts = ACCOUNTS.map((candidate) => candidate.merchantAccountId === 'account-eur'
    ? { ...candidate, threeDSecurePolicy: 'required' }
    : candidate);
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
  });

  const response = await harness.start(merchantManagedBody({
    scenarioId: 'eur-recurring',
    currency: 'EUR',
    amount: '9.00',
    nonce: 'unverified-eur-nonce',
  }));

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'THREE_D_SECURE_REQUIRED');
  assert.match(response.body.error.message, /bank check \(3D Secure\) before saving the card/);
  assert.match(response.body.error.message, /Nothing was saved\./);
  assert.equal(response.body.retrySafe, true);
  assert.equal(response.body.route.account.threeDSecurePolicy, 'required');
  assert.equal(response.body.threeDSecureVerification.passed, false);
  assert.equal(response.body.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(harness.calls.nonceInspection.length, 1);
  assert.deepEqual(harness.calls.vault, []);
  assert.deepEqual(harness.calls.sale, []);
  assert.equal(harness.store.events.at(-1).type, 'three_d_secure');
  assert.equal(harness.store.events.at(-1).stage, 6);
  assert.equal(harness.store.events.at(-1).outcome, 'blocked');
  assert.equal(
    harness.store.events.at(-1).threeDSecureEvidenceScope,
    'vault_setup'
  );
  assert.equal(
    harness.store.events.at(-1).transactionThreeDSecureAuthenticated,
    false
  );
  assertNoSensitiveOutput(response.text, ['unverified-eur-nonce']);
});

test('required recurring 3D Secure proof is scoped to vault setup and the recurring mandate', async () => {
  const accounts = ACCOUNTS.map((candidate) => candidate.merchantAccountId === 'account-eur'
    ? { ...candidate, threeDSecurePolicy: 'required' }
    : candidate);
  const threeDSecureInfo = {
    status: 'authenticate_successful',
    liabilityShiftPossible: true,
    liabilityShifted: true,
  };
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
    nonceResultFactory: () => ({
      type: 'CreditCard',
      details: { cardType: 'Visa', lastFour: '2701' },
      threeDSecureInfo,
    }),
  });

  const response = await harness.start(merchantManagedBody({
    scenarioId: 'eur-recurring',
    currency: 'EUR',
    amount: '9.00',
    nonce: 'authenticated-eur-nonce',
  }));

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.threeDSecureVerification.policy, 'required');
  assert.equal(response.body.threeDSecureVerification.liabilityShifted, true);
  assert.equal(response.body.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(harness.calls.vault.length, 1);
  assert.equal(harness.calls.sale.length, 1);
  const vaultEvent = harness.store.events.find((event) => event.type === 'vault');
  const transactionEvent = harness.store.get(response.body.auditEventId);
  assert.equal(vaultEvent.threeDSecureStatus, 'authenticate_successful');
  assert.equal(vaultEvent.liabilityShifted, true);
  assert.equal(vaultEvent.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(transactionEvent.threeDSecurePolicy, 'required');
  assert.equal(transactionEvent.liabilityShifted, true);
  assert.equal(transactionEvent.threeDSecureEvidenceScope, 'vault_setup');
  assert.equal(transactionEvent.transactionThreeDSecureAuthenticated, false);
  assertNoSensitiveOutput(response.text, ['authenticated-eur-nonce']);
});

test('required 3D Secure Model B stops before vaulting because setup proof cannot authenticate the subscription transaction', async () => {
  const accounts = ACCOUNTS.map((candidate) =>
    candidate.merchantAccountId === 'account-eur'
      ? { ...candidate, threeDSecurePolicy: 'required' }
      : candidate
  );
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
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

  const response = await harness.start(subscriptionBody({
    scenarioId: 'eur-recurring',
    currency: 'EUR',
    planId: 'eur-monthly',
    nonce: 'authenticated-eur-subscription-nonce',
  }));

  assert.equal(response.status, 422);
  assert.equal(
    response.body.error.code,
    'THREE_D_SECURE_SUBSCRIPTION_REAUTH_REQUIRED'
  );
  assert.match(response.body.error.message, /cannot safely carry a one-use authentication/);
  assert.match(response.body.error.message, /no customer or subscription was requested/);
  assert.equal(response.body.retrySafe, true);
  assert.equal(response.body.threeDSecureVerification.passed, true);
  assert.equal(response.body.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(harness.calls.nonceInspection.length, 1);
  assert.deepEqual(harness.calls.vault, []);
  assert.deepEqual(harness.calls.subscriptionCreate, []);
  assert.equal(harness.store.events.length, 1);
  assert.equal(harness.store.events[0].type, 'route_resolution');
  assertNoSensitiveOutput(response.text, ['authenticated-eur-subscription-nonce']);
});

test('optional Model B separates vault-setup 3D Secure evidence from subscription transaction evidence', async () => {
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

  const response = await harness.start(subscriptionBody({
    nonce: 'optional-authenticated-subscription-nonce',
  }));

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(response.body.vaultThreeDSecureVerification.liabilityShifted, true);
  assert.equal(
    response.body.threeDSecureVerification.evidenceScope,
    'subscription_transaction'
  );
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(response.body.threeDSecureVerification.performed, false);
  assert.equal(response.body.threeDSecureVerification.liabilityShifted, null);

  const vaultEvent = harness.store.events.find((event) => event.type === 'vault');
  const subscriptionEvent = harness.store.get(response.body.auditEventId);
  assert.equal(vaultEvent.liabilityShifted, true);
  assert.equal(subscriptionEvent.liabilityShifted, null);
  assert.equal(subscriptionEvent.threeDSecureEvidenceScope, 'subscription_transaction');
  assert.equal(subscriptionEvent.transactionThreeDSecureAuthenticated, false);
  assert.equal(subscriptionEvent.vaultThreeDSecureVerification.liabilityShifted, true);
  assertNoSensitiveOutput(response.text, ['optional-authenticated-subscription-nonce']);
});

test('vaulted one-time follow-up requires fresh authentication on a required target', async () => {
  const accounts = ACCOUNTS.map((candidate) => {
    if (candidate.merchantAccountId === 'account-usd-sale') {
      return { ...candidate, threeDSecurePolicy: 'required' };
    }
    return candidate;
  });
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
  });
  const started = await harness.start(merchantManagedBody());
  assert.equal(started.status, 200);
  assert.equal(started.body.threeDSecureVerification.policy, 'optional');
  assert.equal(started.body.threeDSecureVerification.performed, false);
  const saleCount = harness.calls.sale.length;

  const response = await harness.oneTime(started.body.auditEventId);

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'THREE_D_SECURE_FRESH_AUTHENTICATION_REQUIRED');
  assert.equal(response.body.retrySafe, true);
  assert.equal(response.body.route.account.merchantAccountId, 'account-usd-sale');
  assert.equal(response.body.threeDSecureVerification.policy, 'required');
  assert.equal(response.body.threeDSecureVerification.passed, false);
  assert.equal(
    response.body.threeDSecureVerification.evidenceScope,
    'vaulted_one_time_transaction'
  );
  assert.equal(harness.calls.sale.length, saleCount);
});

test('historical shifted liability never authorizes a new required vaulted one-time charge', async () => {
  const accounts = ACCOUNTS.map((candidate) =>
    candidate.merchantAccountId === 'account-usd-sale'
      ? { ...candidate, threeDSecurePolicy: 'required' }
      : candidate
  );
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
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
  const started = await harness.start(merchantManagedBody());
  assert.equal(started.status, 200);
  assert.equal(started.body.threeDSecureVerification.liabilityShifted, true);
  const saleCount = harness.calls.sale.length;

  const response = await harness.oneTime(started.body.auditEventId);

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'THREE_D_SECURE_FRESH_AUTHENTICATION_REQUIRED');
  assert.equal(response.body.threeDSecureVerification.passed, false);
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(response.body.threeDSecureVerification.liabilityShifted, null);
  assert.equal(response.body.vaultThreeDSecureVerification.liabilityShifted, true);
  assert.equal(
    response.body.vaultThreeDSecureVerification.evidenceScope,
    'vault_setup'
  );
  assert.equal(harness.calls.sale.length, saleCount);
});

test('required Model A next cycle blocks missing setup proof before sale', async () => {
  const accounts = ACCOUNTS.map((candidate) =>
    candidate.merchantAccountId === 'account-usd-recurring'
      ? { ...candidate, threeDSecurePolicy: 'required' }
      : candidate
  );
  const root = recurringRootEvent({
    threeDSecurePolicy: 'required',
    threeDSecureStatus: null,
    liabilityShiftPossible: null,
    liabilityShifted: null,
  });
  const harness = createHarness({
    catalogService: createFakeCatalog({ accounts }),
    store: createFakeStore({ seed: [root] }),
  });

  const response = await harness.nextCycle(root.id);

  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'THREE_D_SECURE_EVIDENCE_REQUIRED');
  assert.equal(response.body.retrySafe, true);
  assert.deepEqual(harness.calls.sale, []);
});
