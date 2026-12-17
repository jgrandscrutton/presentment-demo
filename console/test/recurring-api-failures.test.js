'use strict';

// Recurring API, audit persistence, outcome-unknown answers, redaction and failed first cycles. Shared setup is in support/recurring-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  assertNoSensitiveOutput,
  clone,
  createFakeStore,
  createHarness,
  merchantManagedBody,
  saleResult,
  subscriptionBody,
  vaultResult,
} = require('./support/recurring-harness');

test('responses and audit events redact the nonce, vault token, card data, and SDK-only credentials', async () => {
  const secrets = {
    nonce: 'nonce-must-never-leak',
    token: 'vault-token-must-never-leak',
    number: '4111111111111111',
    cvv: '321',
    privateKey: 'private-key-must-never-leak',
  };
  const harness = createHarness({
    vaultResultFactory(request) {
      return vaultResult(request, {
        paymentMethod: {
          token: secrets.token,
          number: secrets.number,
          cvv: secrets.cvv,
        },
        result: {
          message: `token: ${secrets.token}`,
          privateKey: secrets.privateKey,
        },
      });
    },
    saleResultFactory(request) {
      return saleResult(request, {
        transaction: {
          paymentMethodToken: secrets.token,
          paymentMethodNonce: secrets.nonce,
          creditCard: { number: secrets.number, cvv: secrets.cvv },
        },
        result: { privateKey: secrets.privateKey },
      });
    },
  });
  const response = await harness.start(merchantManagedBody({ nonce: secrets.nonce }));

  assert.equal(response.status, 200);
  assertNoSensitiveOutput(response.text, Object.values(secrets));
  assertNoSensitiveOutput(harness.store.events, Object.values(secrets));
});

test('audit persistence fails safely before Braintree and warns against retry after a gateway mutation', async (t) => {
  await t.test('route audit failure is retry-safe and performs no mutation', async () => {
    const store = createFakeStore({ failAppend: () => true });
    const harness = createHarness({ store });
    const response = await harness.start(merchantManagedBody());

    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, 'AUDIT_PERSISTENCE_FAILED');
    assert.equal(response.body.retrySafe, true);
    assert.deepEqual(harness.calls.vault, []);
    assert.deepEqual(harness.calls.sale, []);
  });

  await t.test('vault audit failure stops billing after the vault mutation', async () => {
    const store = createFakeStore({
      failAppend: (event) => event.type === 'vault',
    });
    const harness = createHarness({ store });
    const response = await harness.start(merchantManagedBody());

    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, 'AUDIT_PERSISTENCE_FAILED');
    assert.equal(response.body.retrySafe, false);
    assert.equal(harness.calls.vault.length, 1);
    assert.deepEqual(harness.calls.sale, []);
  });

  await t.test('final audit failure preserves the known success but disables retry and follow-up authority', async () => {
    const store = createFakeStore({
      failAppend: (event) => event.type === 'transaction',
    });
    const harness = createHarness({ store });
    const response = await harness.start(merchantManagedBody());

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.audit.persisted, false);
    assert.equal(response.body.auditEventId, null);
    assert.equal(response.body.retrySafe, false);
    assert.match(response.body.audit.warning, /Do not retry/i);
    assert.equal(harness.calls.sale.length, 1);
  });
});

test('a thrown billing request is recorded as outcome-unknown and never reported retry-safe', async () => {
  const harness = createHarness({
    gatewayOverrides: {
      async createSale(request) {
        harness.calls.sale.push(clone(request));
        throw new Error('connection closed after write');
      },
    },
  });
  const response = await harness.start(merchantManagedBody());

  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'BRAINTREE_REQUEST_OUTCOME_UNKNOWN');
  assert.equal(response.body.retrySafe, false);
  assert.equal(response.body.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(harness.calls.sale.length, 1);
  const event = harness.store.events.find((candidate) =>
    candidate.outcome === 'gateway_error'
  );
  assert.ok(event);
  assert.equal(event.threeDSecureEvidenceScope, 'vault_setup');
  assert.equal(event.transactionThreeDSecureAuthenticated, false);
  assert.equal(event.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
});

test('a thrown Model B creation keeps subscription and vault evidence separate', async () => {
  const harness = createHarness({
    subscriptionResultFactory() {
      throw new Error('connection closed after subscription write');
    },
  });
  const response = await harness.start(subscriptionBody());

  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'BRAINTREE_REQUEST_OUTCOME_UNKNOWN');
  assert.equal(response.body.retrySafe, false);
  assert.equal(
    response.body.threeDSecureVerification.evidenceScope,
    'subscription_transaction'
  );
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(response.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  const event = harness.store.events.at(-1);
  assert.equal(event.type, 'subscription');
  assert.equal(event.outcome, 'gateway_error');
  assert.equal(event.threeDSecureEvidenceScope, 'subscription_transaction');
  assert.equal(event.transactionThreeDSecureAuthenticated, false);
  assert.equal(event.threeDSecureVerification.evidenceScope, 'subscription_transaction');
  assert.equal(event.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
});

test('a thrown follow-up sale keeps scoped setup evidence on the ambiguous event', async () => {
  const harness = createHarness({
    saleResultFactory(request) {
      if (request.transactionSource === 'recurring') {
        throw new Error('connection closed after recurring write');
      }
      return saleResult(request);
    },
  });
  const started = await harness.start(merchantManagedBody());
  const response = await harness.nextCycle(started.body.auditEventId);

  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'BRAINTREE_REQUEST_OUTCOME_UNKNOWN');
  assert.equal(response.body.retrySafe, false);
  assert.equal(response.body.threeDSecureVerification.evidenceScope, 'vault_setup');
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  const event = harness.store.events.at(-1);
  assert.equal(event.outcome, 'gateway_error');
  assert.equal(event.threeDSecureEvidenceScope, 'vault_setup');
  assert.equal(event.transactionThreeDSecureAuthenticated, false);
  assert.equal(event.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
});

test('a thrown vaulted one-time sale keeps transaction and setup evidence separate', async () => {
  const harness = createHarness({
    saleResultFactory(request) {
      if (!request.transactionSource) {
        throw new Error('connection closed after one-time write');
      }
      return saleResult(request);
    },
  });
  const started = await harness.start(merchantManagedBody());
  const response = await harness.oneTime(started.body.auditEventId);

  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'BRAINTREE_REQUEST_OUTCOME_UNKNOWN');
  assert.equal(response.body.retrySafe, false);
  assert.equal(
    response.body.threeDSecureVerification.evidenceScope,
    'vaulted_one_time_transaction'
  );
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(response.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  const event = harness.store.events.at(-1);
  assert.equal(event.outcome, 'gateway_error');
  assert.equal(
    event.threeDSecureEvidenceScope,
    'vaulted_one_time_transaction'
  );
  assert.equal(event.transactionThreeDSecureAuthenticated, false);
  assert.equal(event.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
});

test('a failed first cycle cannot authorize a subsequent recurring or one-time charge', async () => {
  const harness = createHarness({
    saleResultFactory(request) {
      return saleResult(request, { result: { success: false, message: 'Declined.' } });
    },
  });
  const started = await harness.start(merchantManagedBody());

  assert.equal(started.status, 422);
  assert.equal(started.body.error.code, 'BRAINTREE_RECURRING_FAILED');
  assert.match(started.body.auditEventId, /^event-/);
  const next = await harness.nextCycle(started.body.auditEventId);
  const oneTime = await harness.oneTime(started.body.auditEventId);

  assert.equal(next.status, 409);
  assert.equal(next.body.error.code, 'RECURRING_START_NOT_SUCCESSFUL');
  assert.equal(next.body.retrySafe, true);
  assert.equal(oneTime.status, 409);
  assert.equal(oneTime.body.error.code, 'RECURRING_START_NOT_SUCCESSFUL');
  assert.equal(harness.calls.sale.length, 1);
});

test('a thrown subscription cancellation records an ambiguous action event', async () => {
  const harness = createHarness({
    gatewayOverrides: {
      async cancelSubscription(request) {
        harness.calls.subscriptionCancel.push(clone(request));
        throw new Error('connection closed after cancellation write');
      },
    },
  });
  const started = await harness.start(subscriptionBody());
  const response = await harness.cancelSubscription(started.body.auditEventId);

  assert.equal(response.status, 502);
  assert.equal(response.body.error.code, 'BRAINTREE_REQUEST_OUTCOME_UNKNOWN');
  assert.equal(response.body.retrySafe, false);
  assert.equal(
    response.body.threeDSecureVerification.evidenceScope,
    'subscription_transaction'
  );
  assert.equal(response.body.threeDSecureVerification.transactionAuthenticated, false);
  assert.equal(response.body.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
  const event = harness.store.events.at(-1);
  assert.equal(event.type, 'subscription_action');
  assert.equal(event.action, 'cancel');
  assert.equal(event.outcome, 'gateway_error');
  assert.equal(event.relatedEventId, started.body.auditEventId);
  assert.equal(event.threeDSecureEvidenceScope, 'subscription_transaction');
  assert.equal(event.transactionThreeDSecureAuthenticated, false);
  assert.equal(event.threeDSecureVerification.evidenceScope, 'subscription_transaction');
  assert.equal(event.vaultThreeDSecureVerification.evidenceScope, 'vault_setup');
});
