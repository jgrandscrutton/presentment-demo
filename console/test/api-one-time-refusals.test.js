'use strict';

// One-time payment API: refusals before the sale (amounts, routing intent),
// route verification failures and audit persistence failures.
// Shared setup is in test/support/api-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAccount,
  createFakeCatalogService,
  withHarness,
  assertNoSensitiveOutput,
} = require('./support/api-harness');

test('JPY payments accept canonical whole amounts and reject decimals before sale', async () => {
  const catalogService = createFakeCatalogService({
    accounts: [
      createAccount('account-jpy', 'JPY', ['one_time', 'recurring'], {
        isDefault: true,
      }),
    ],
  });
  const saleResult = (request) => ({
    success: true,
    message: 'Approved',
    transaction: {
      id: 'txn-jpy-001',
      status: 'submitted_for_settlement',
      type: 'sale',
      amount: request.amount,
      currencyIsoCode: 'JPY',
      merchantAccountId: request.merchantAccountId,
      paymentInstrumentType: 'credit_card',
    },
  });

  await withHarness(
    { catalogService, saleResult },
    async ({ post, calls }) => {
      const wholeAmount = await post('/payments/one-time', {
        scenarioId: 'jpy-one-time',
        currency: 'JPY',
        paymentType: 'one_time',
        amount: '10',
        paymentMethodNonce: 'fake-valid-jpy-nonce',
      });

      assert.equal(wholeAmount.status, 200);
      assert.equal(wholeAmount.body.success, true);
      assert.equal(wholeAmount.body.request.amount, '10');
      assert.equal(wholeAmount.body.braintreeResult.transaction.amount, '10');
      assert.equal(
        wholeAmount.body.route.account.merchantAccountId,
        'account-jpy'
      );
      assert.equal(calls.sale.length, 1);
      assert.equal(calls.sale[0].amount, '10');

      const decimalAmount = await post('/payments/one-time', {
        scenarioId: 'jpy-one-time',
        currency: 'JPY',
        paymentType: 'one_time',
        amount: '10.00',
        paymentMethodNonce: 'fake-valid-jpy-nonce',
      });

      assert.equal(decimalAmount.status, 400);
      assert.equal(decimalAmount.body.error.code, 'INVALID_AMOUNT');
      assert.match(decimalAmount.body.error.message, /whole-number amount.*JPY/i);
      assert.equal(calls.sale.length, 1);
      assertNoSensitiveOutput(decimalAmount.text, ['fake-valid-jpy-nonce']);
    }
  );
});

test('unsupported or missing routing intent fails before any gateway call', async () => {
  await withHarness({}, async ({ post, calls, store }) => {
    const unsupported = await post('/payments/one-time', {
      scenarioId: 'jpy-attempt',
      currency: 'JPY',
      paymentType: 'one_time',
      amount: '10.00',
      paymentMethodNonce: 'fake-valid-nonce',
    });

    assert.equal(unsupported.status, 422);
    assert.equal(unsupported.body.error.code, 'NO_ROUTE');
    assert.equal(unsupported.body.route.matched, false);

    const missing = await post('/payments/one-time', {
      scenarioId: 'missing-intent',
      amount: '10.00',
      paymentMethodNonce: 'fake-valid-nonce',
    });

    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, 'INVALID_PAYMENT_TYPE');
    assert.equal(missing.body.success, false);
    assert.deepEqual(calls, { clientToken: [], sale: [] });
    assert.equal(store.events.length, 2);
    assert.ok(store.events.every((event) => event.outcome === 'no_route'));
    assertNoSensitiveOutput(unsupported.text, ['fake-valid-nonce']);
    assertNoSensitiveOutput(missing.text, ['fake-valid-nonce']);
  });
});

test('a successful gateway response with the wrong merchant account fails route verification', async () => {
  await withHarness({
    saleResult: {
      success: true,
      message: 'Approved',
      transaction: {
        id: 'txn-wrong-route',
        status: 'submitted_for_settlement',
        amount: '18.00',
        currencyIsoCode: 'EUR',
        merchantAccountId: 'account-usd-sale',
      },
    },
  }, async ({ post, calls, store }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'eur-verification',
      currency: 'EUR',
      paymentType: 'one_time',
      amount: '18.00',
      paymentMethodNonce: 'fake-valid-nonce',
    });

    assert.equal(response.status, 502);
    assert.equal(response.body.success, false);
    assert.equal(response.body.error.code, 'ROUTE_VERIFICATION_FAILED');
    assert.match(response.body.error.message, /Do not retry/i);
    assert.equal(response.body.verification.passed, false);
    assert.equal(response.body.verification.expectedMerchantAccountId, 'account-eur');
    assert.equal(response.body.verification.actualMerchantAccountId, 'account-usd-sale');
    assert.equal(calls.sale.length, 1);
    assert.equal(calls.sale[0].merchantAccountId, 'account-eur');
    assert.equal(store.events.at(-1).outcome, 'failed');
  });
});

test('a gateway exception reports when its failed-attempt audit event cannot be saved', async () => {
  let appendCount = 0;
  const store = {
    append(event) {
      appendCount += 1;
      if (appendCount === 2) {
        throw new Error('disk unavailable');
      }
      return { ...structuredClone(event), id: `event-${appendCount}` };
    },
  };

  await withHarness({
    store,
    saleResult() {
      throw new Error('gateway connection failed');
    },
  }, async ({ post, calls }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'gbp-one-time',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '17.00',
      paymentMethodNonce: 'fake-valid-nonce',
    });

    assert.equal(response.status, 502);
    assert.equal(response.body.error.code, 'BRAINTREE_REQUEST_FAILED');
    assert.equal(response.body.audit.persisted, false);
    assert.match(response.body.audit.warning, /Control Panel before retrying/i);
    assert.equal(response.body.auditEventId, null);
    assert.equal(calls.sale.length, 1);
    assert.equal(appendCount, 2);
  });
});

test('gateway and client-token exceptions return safe routed errors and record the failed sale attempt', async () => {
  await withHarness({ tokenError: new Error('privateKey=do-not-leak') }, async ({ post }) => {
    const tokenResponse = await post('/client-token', {
      scenarioId: 'eur-one-time',
      currency: 'EUR',
      paymentType: 'one_time',
    });

    assert.equal(tokenResponse.status, 502);
    assert.equal(tokenResponse.body.error.code, 'BRAINTREE_REQUEST_FAILED');
    assert.equal(tokenResponse.body.route.account.merchantAccountId, 'account-eur');
    assert.equal(tokenResponse.text.includes('do-not-leak'), false);
  });

  await withHarness({
    saleResult() {
      throw new Error('paymentMethodNonce=fake-valid-nonce-do-not-leak');
    },
  }, async ({ post, store }) => {
    const saleResponse = await post('/payments/one-time', {
      scenarioId: 'gbp-one-time',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '15.00',
      paymentMethodNonce: 'fake-valid-nonce-do-not-leak',
    });

    assert.equal(saleResponse.status, 502);
    assert.equal(saleResponse.body.error.code, 'BRAINTREE_REQUEST_FAILED');
    assert.equal(saleResponse.text.includes('fake-valid-nonce-do-not-leak'), false);
    assert.equal(store.events.at(-1).outcome, 'gateway_error');
    assert.equal(JSON.stringify(store.events).includes('fake-valid-nonce-do-not-leak'), false);
  });
});

test('a completed payment remains successful and warns against retry when audit persistence fails', async () => {
  let appendCount = 0;
  const store = {
    events: [],
    append(event) {
      appendCount += 1;
      if (appendCount === 2) {
        throw new Error('disk unavailable');
      }
      const stored = { ...structuredClone(event), id: `event-${appendCount}` };
      this.events.push(stored);
      return stored;
    },
  };

  await withHarness({
    store,
    saleResult: {
      success: true,
      message: 'Approved',
      transaction: {
        id: 'txn-audit-warning',
        status: 'submitted_for_settlement',
        amount: '16.00',
        currencyIsoCode: 'GBP',
        merchantAccountId: 'account-gbp',
        paymentInstrumentType: 'credit_card',
      },
    },
  }, async ({ post, calls }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'gbp-one-time',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '16.00',
      paymentMethodNonce: 'fake-valid-nonce',
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.verification.passed, true);
    assert.equal(response.body.audit.persisted, false);
    assert.match(response.body.audit.warning, /Do not retry/i);
    assert.equal(response.body.braintreeResult.transaction.id, 'txn-audit-warning');
    assert.equal(calls.sale.length, 1);
    assert.equal(appendCount, 2);
  });
});
