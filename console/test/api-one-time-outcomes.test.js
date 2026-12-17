'use strict';

// One-time payment API: returned transactions that disagree with the plan, the
// expected Sandbox declines and rejections, and PayPal outcomes.
// Shared setup is in test/support/api-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAccount,
  createFakeCatalogService,
  withHarness,
  assertNoSensitiveOutput,
} = require('./support/api-harness');

test('a returned instrument mismatch is an ambiguous completed transaction and must not be retried', async () => {
  const catalogService = createFakeCatalogService({
    accounts: [
      createAccount('account-gbp', 'GBP', ['one_time'], {
        paymentMethods: ['card', 'paypal'],
      }),
    ],
  });

  await withHarness({
    catalogService,
    nonceDetails: { type: 'PayPalAccount', details: { payerInfo: {} } },
    saleResult: {
      success: true,
      transaction: {
        id: 'txn-instrument-mismatch',
        status: 'submitted_for_settlement',
        amount: '19.00',
        currencyIsoCode: 'GBP',
        merchantAccountId: 'account-gbp',
        paymentInstrumentType: 'credit_card',
      },
    },
  }, async ({ post, calls, store }) => {
    const response = await post('/payments/one-time', {
      currency: 'GBP',
      paymentType: 'one_time',
      paymentMethod: 'paypal',
      amount: '19.00',
      paymentMethodNonce: 'paypal-nonce-secret',
    });

    assert.equal(response.status, 502);
    assert.equal(response.body.error.code, 'PAYMENT_METHOD_VERIFICATION_FAILED');
    assert.match(response.body.error.message, /Do not retry/i);
    assert.equal(response.body.paymentMethodVerification.passed, false);
    assert.equal(response.body.paymentMethodVerification.actualPaymentMethod, 'card');
    assert.equal(calls.sale.length, 1);
    assert.equal(store.events.at(-1).verified, false);
    assert.equal(store.events.at(-1).outcome, 'failed');
  });
});

test('authorize-only creates an authorization without submitting it for settlement', async () => {
  const saleResult = (request) => ({
    success: true,
    message: 'Authorized',
    transaction: {
      id: 'txn-authorized-001',
      status: 'authorized',
      type: 'sale',
      amount: request.amount,
      currencyIsoCode: 'GBP',
      merchantAccountId: request.merchantAccountId,
      paymentInstrumentType: 'credit_card',
    },
  });

  await withHarness({ saleResult }, async ({ post, calls, store }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'gbp-one-time',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '21.00',
      transactionMode: 'authorize_only',
      expectedOutcome: 'approved',
      paymentMethodNonce: 'fake-valid-nonce',
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.paymentApproved, true);
    assert.equal(response.body.transactionStatus, 'authorized');
    assert.deepEqual(response.body.demoOutcome, {
      expected: 'approved',
      actual: 'approved',
      matched: true,
    });
    assert.equal(calls.sale.length, 1);
    assert.equal(calls.sale[0].submitForSettlement, false);
    assert.equal(store.events.at(-1).stage, 2);
    assert.equal(store.events.at(-1).transactionMode, 'authorize_only');
    assert.equal(store.events.at(-1).transactionStatus, 'authorized');
    assert.equal(store.events.at(-1).outcome, 'authorized');
  });
});

test('expected processor declines and gateway rejections are successful demo observations, not approved payments', async (t) => {
  const cases = [
    {
      expectedOutcome: 'processor_declined',
      amount: '2001.00',
      status: 'processor_declined',
      processorResponseCode: '2001',
      outcome: 'expected_processor_declined',
    },
    {
      expectedOutcome: 'gateway_rejected',
      amount: '5001.00',
      status: 'gateway_rejected',
      gatewayRejectionReason: 'application_incomplete',
      outcome: 'expected_gateway_rejected',
    },
  ];

  for (const fixture of cases) {
    await t.test(fixture.expectedOutcome, async () => {
      const saleResult = (request) => ({
        success: false,
        message: 'Expected Sandbox failure',
        transaction: {
          id: `txn-${fixture.expectedOutcome}`,
          status: fixture.status,
          amount: request.amount,
          currencyIsoCode: 'GBP',
          merchantAccountId: request.merchantAccountId,
          paymentInstrumentType: 'credit_card',
          processorResponseCode: fixture.processorResponseCode,
          gatewayRejectionReason: fixture.gatewayRejectionReason,
        },
      });

      await withHarness({ saleResult }, async ({ post, calls, store }) => {
        const response = await post('/payments/one-time', {
          scenarioId: 'manual',
          currency: 'GBP',
          paymentType: 'one_time',
          amount: fixture.amount,
          expectedOutcome: fixture.expectedOutcome,
          paymentMethodNonce: 'fake-valid-nonce',
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);
        assert.equal(response.body.paymentApproved, false);
        assert.deepEqual(response.body.demoOutcome, {
          expected: fixture.expectedOutcome,
          actual: fixture.expectedOutcome,
          matched: true,
        });
        assert.equal(response.body.braintreeResult.success, false);
        assert.equal(response.body.verification.passed, true);
        assert.equal(calls.sale.length, 1);
        assert.equal(calls.sale[0].amount, fixture.amount);
        assert.equal(calls.sale[0].submitForSettlement, true);
        assert.equal(store.events.at(-1).outcome, fixture.outcome);
        assert.equal(store.events.at(-1).stage, 2);
      });
    });
  }
});

test('a PayPal decline or rejection is a clean, recorded observation with no card fields', async (t) => {
  const cases = [
    {
      expectedOutcome: 'processor_declined',
      amount: '2001.00',
      status: 'processor_declined',
      processorResponseCode: '2038',
      outcome: 'expected_processor_declined',
    },
    {
      expectedOutcome: 'gateway_rejected',
      amount: '5001.00',
      status: 'gateway_rejected',
      gatewayRejectionReason: 'application_incomplete',
      outcome: 'expected_gateway_rejected',
    },
  ];

  for (const fixture of cases) {
    await t.test(`PayPal ${fixture.expectedOutcome}`, async () => {
      const catalogService = createFakeCatalogService({
        accounts: [
          createAccount('account-gbp', 'GBP', ['one_time'], {
            isDefault: true,
            paymentMethods: ['card', 'paypal'],
          }),
        ],
      });
      const saleResult = (request) => ({
        success: false,
        message: 'Expected PayPal Sandbox failure',
        transaction: {
          id: `txn-paypal-${fixture.expectedOutcome}`,
          status: fixture.status,
          amount: request.amount,
          currencyIsoCode: 'GBP',
          merchantAccountId: request.merchantAccountId,
          paymentInstrumentType: 'paypal_account',
          processorResponseCode: fixture.processorResponseCode,
          gatewayRejectionReason: fixture.gatewayRejectionReason,
          paypalAccount: { payerEmail: 'sandbox-buyer@example.test', paymentId: 'PAY-SANDBOX' },
        },
      });

      await withHarness({
        catalogService,
        saleResult,
        nonceDetails: {
          type: 'PayPalAccount',
          details: { payerInfo: { countryCode: 'GB' } },
        },
      }, async ({ post, calls, store }) => {
        const response = await post('/payments/one-time', {
          scenarioId: 'gbp-paypal',
          currency: 'GBP',
          paymentType: 'one_time',
          paymentMethod: 'paypal',
          amount: fixture.amount,
          expectedOutcome: fixture.expectedOutcome,
          paymentMethodNonce: 'paypal-nonce-secret',
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);
        assert.equal(response.body.paymentApproved, false);
        assert.deepEqual(response.body.demoOutcome, {
          expected: fixture.expectedOutcome,
          actual: fixture.expectedOutcome,
          matched: true,
        });
        assert.equal(response.body.paymentMethodVerification.passed, true);
        assert.equal(response.body.threeDSecureVerification.applicable, false);
        assert.equal(calls.sale.length, 1);
        assert.equal(calls.sale[0].amount, fixture.amount);
        assert.equal(store.events.at(-1).outcome, fixture.outcome);
        assert.equal(store.events.at(-1).paymentMethodType, 'paypal');
        assert.equal(store.events.at(-1).responsePaymentInstrumentType, 'paypal_account');
        // No card-only fields reach the business view.
        const cardFields = JSON.stringify(response.body).match(/creditCard|cardType|lastTwo|lastFour|bin"/g);
        assert.equal(cardFields, null);
        assertNoSensitiveOutput(response.text, ['paypal-nonce-secret']);
      });
    });
  }
});

test('a PayPal decline at any amount other than its Sandbox trigger never reaches Braintree', async () => {
  const catalogService = createFakeCatalogService({
    accounts: [
      createAccount('account-gbp', 'GBP', ['one_time'], {
        isDefault: true,
        paymentMethods: ['card', 'paypal'],
      }),
    ],
  });

  await withHarness({
    catalogService,
    nonceDetails: { type: 'PayPalAccount', details: { payerInfo: { countryCode: 'GB' } } },
  }, async ({ post, calls }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'gbp-paypal',
      currency: 'GBP',
      paymentType: 'one_time',
      paymentMethod: 'paypal',
      amount: '10.00',
      expectedOutcome: 'processor_declined',
      paymentMethodNonce: 'paypal-nonce-secret',
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'INVALID_AMOUNT');
    assert.equal(calls.sale.length, 0);
  });
});

test('sandbox outcomes require their exact documented amount and valid choices', async () => {
  await withHarness({}, async ({ post, calls }) => {
    const wrongTrigger = await post('/payments/one-time', {
      scenarioId: 'manual',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '20.01',
      expectedOutcome: 'processor_declined',
      paymentMethodNonce: 'fake-valid-nonce',
    });
    assert.equal(wrongTrigger.status, 400);
    assert.equal(wrongTrigger.body.error.code, 'INVALID_AMOUNT');
    assert.match(wrongTrigger.body.error.message, /2001\.00/);

    const invalidMode = await post('/payments/one-time', {
      scenarioId: 'manual',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '20.01',
      transactionMode: 'capture-everything',
      paymentMethodNonce: 'fake-valid-nonce',
    });
    assert.equal(invalidMode.status, 400);
    assert.equal(invalidMode.body.error.code, 'INVALID_TRANSACTION_MODE');

    const invalidOutcome = await post('/payments/one-time', {
      scenarioId: 'manual',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '20.01',
      expectedOutcome: 'maybe',
      paymentMethodNonce: 'fake-valid-nonce',
    });
    assert.equal(invalidOutcome.status, 400);
    assert.equal(invalidOutcome.body.error.code, 'INVALID_EXPECTED_OUTCOME');
    assert.equal(calls.sale.length, 0);
  });
});

test('an unexpected approval is not reported as a matched decline demonstration', async () => {
  await withHarness({
    saleResult: {
      success: true,
      message: 'Approved',
      transaction: {
        id: 'txn-unexpected-approval',
        status: 'submitted_for_settlement',
        amount: '2001.00',
        currencyIsoCode: 'GBP',
        merchantAccountId: 'account-gbp',
        paymentInstrumentType: 'credit_card',
      },
    },
  }, async ({ post, calls, store }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'manual',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '2001.00',
      expectedOutcome: 'processor_declined',
      paymentMethodNonce: 'fake-valid-nonce',
    });

    assert.equal(response.status, 422);
    assert.equal(response.body.success, false);
    assert.equal(response.body.paymentApproved, true);
    assert.equal(response.body.error.code, 'UNEXPECTED_DEMO_OUTCOME');
    assert.equal(
      response.body.error.message,
      'Braintree approved this payment, but the plan was Declined by the bank. Do not retry this transaction.'
    );
    assert.deepEqual(response.body.demoOutcome, {
      expected: 'processor_declined',
      actual: 'approved',
      matched: false,
    });
    assert.equal(calls.sale.length, 1);
    assert.equal(store.events.at(-1).outcome, 'unexpected_approved');
  });
});
