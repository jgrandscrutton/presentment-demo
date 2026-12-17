'use strict';

// One-time payment API: the successful sale path, nonce proof and retry-safe
// nonce inspection outages.
// Shared setup is in test/support/api-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAccount,
  createFakeCatalogService,
  withHarness,
  assertNoSensitiveOutput,
} = require('./support/api-harness');

test('one-time payment executes against the routed account, verifies it, and exposes only safe result data', async () => {
  const submittedNonce = 'fake-valid-nonce-endpoint-secret';
  const maliciousClientToken = 'browser-client-token-secret';
  const maliciousPrivateKey = 'browser-private-key-secret';
  const rawPaymentToken = 'vault-token-server-secret';
  const rawCardNumber = '4111111111111111';
  const resultMessageNonce = 'fake-result-message-nonce-secret';
  const gatewayResult = {
    success: true,
    message: `Approved; payment method nonce: ${resultMessageNonce}`,
    clientToken: 'raw-result-client-token-secret',
    privateKey: 'raw-result-private-key-secret',
    transaction: {
      id: 'txn-stage1-001',
      status: 'submitted_for_settlement',
      type: 'sale',
      amount: '25.00',
      currencyIsoCode: 'USD',
      merchantAccountId: 'account-usd-sale',
      orderId: 'routing-demo-usd-one-time',
      paymentInstrumentType: 'credit_card',
      processorResponseCode: '1000',
      processorResponseText: 'Approved',
      paymentMethodNonce: submittedNonce,
      paymentMethodToken: rawPaymentToken,
      creditCard: {
        number: rawCardNumber,
        cvv: '123',
      },
    },
  };

  await withHarness({ saleResult: gatewayResult }, async ({ post, calls, store }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'manual',
      currency: 'USD',
      paymentType: 'one_time',
      amount: '25',
      paymentMethodNonce: submittedNonce,
      merchantAccountId: 'browser-cannot-select-an-account',
      clientToken: maliciousClientToken,
      privateKey: maliciousPrivateKey,
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.deepEqual(response.body.request, {
      scenarioId: 'manual',
      currency: 'USD',
      paymentType: 'one_time',
      amount: '25.00',
      paymentMethod: 'card',
      transactionMode: 'submit_for_settlement',
      expectedOutcome: 'approved',
    });
    assert.equal(response.body.route.account.merchantAccountId, 'account-usd-sale');
    assert.equal(response.body.threeDSecureVerification.policy, 'optional');
    assert.equal(response.body.threeDSecureVerification.performed, false);
    assert.equal(response.body.threeDSecureVerification.status, null);
    assert.deepEqual(response.body.verification, {
      passed: true,
      expectedMerchantAccountId: 'account-usd-sale',
      actualMerchantAccountId: 'account-usd-sale',
      explanation: 'Braintree returned the merchant account selected by the routing engine.',
    });
    assert.deepEqual(response.body.braintreeResult.transaction, {
      id: 'txn-stage1-001',
      status: 'submitted_for_settlement',
      type: 'sale',
      amount: '25.00',
      currencyIsoCode: 'USD',
      merchantAccountId: 'account-usd-sale',
      orderId: 'routing-demo-usd-one-time',
      paymentInstrumentType: 'credit_card',
      processorResponseCode: '1000',
      processorResponseText: 'Approved',
    });
    assert.match(response.body.braintreeResult.message, /\[REDACTED\]/);
    assert.equal(
      response.body.controlPanelUrl,
      'https://sandbox.braintreegateway.com/merchants/sandbox_merchant/transactions/txn-stage1-001'
    );
    assert.deepEqual(calls.clientToken, []);
    assert.deepEqual(calls.sale, [
      {
        merchantAccountId: 'account-usd-sale',
        amount: '25.00',
        paymentMethodNonce: submittedNonce,
        orderId: 'routing-demo-manual-1797000000000-request-id',
        submitForSettlement: true,
      },
    ]);

    const secretValues = [
      submittedNonce,
      maliciousClientToken,
      maliciousPrivateKey,
      rawPaymentToken,
      rawCardNumber,
      resultMessageNonce,
      'raw-result-client-token-secret',
      'raw-result-private-key-secret',
    ];
    assertNoSensitiveOutput(response.text, secretValues);
    assertNoSensitiveOutput(store.events, secretValues);
    assert.equal(store.events.length, 2);
    assert.equal(store.events[0].type, 'route_resolution');
    assert.equal(store.events[1].type, 'transaction');
    assert.equal(store.events[1].outcome, 'succeeded');
  });
});

test('PayPal nonce proof and transaction proof preserve the same server-owned route', async () => {
  const catalogService = createFakeCatalogService({
    accounts: [
      createAccount('account-gbp', 'GBP', ['one_time'], {
        isDefault: true,
        paymentMethods: ['card', 'paypal'],
      }),
    ],
  });
  const saleResult = (request) => ({
    success: true,
    message: 'Approved',
    transaction: {
      id: 'txn-paypal-001',
      status: 'submitted_for_settlement',
      amount: request.amount,
      currencyIsoCode: 'GBP',
      merchantAccountId: request.merchantAccountId,
      paymentInstrumentType: 'paypal_account',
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
      scenarioId: 'manual',
      currency: 'GBP',
      paymentType: 'one_time',
      paymentMethod: 'paypal',
      amount: '19.00',
      paymentMethodNonce: 'paypal-nonce-secret',
      merchantAccountId: 'browser-account-spoof',
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.request.paymentMethod, 'paypal');
    assert.equal(response.body.route.account.merchantAccountId, 'account-gbp');
    assert.equal(response.body.currencyVerification.passed, true);
    assert.deepEqual(response.body.paymentMethodVerification, {
      passed: true,
      expectedPaymentMethod: 'paypal',
      actualPaymentMethod: 'paypal',
      actualInstrumentType: 'paypal_account',
      explanation: 'Braintree returned the selected payment method.',
    });
    assert.deepEqual(calls.nonceInspection, [
      { paymentMethodNonce: 'paypal-nonce-secret' },
    ]);
    assert.equal(calls.sale.length, 1);
    assert.equal(calls.sale[0].merchantAccountId, 'account-gbp');
    assert.equal(store.events.at(-1).paymentMethodType, 'paypal');
    assert.equal(store.events.at(-1).responsePaymentInstrumentType, 'paypal_account');
    assertNoSensitiveOutput(response.text, ['paypal-nonce-secret']);
    assertNoSensitiveOutput(store.events, ['paypal-nonce-secret']);
  });
});

test('declared payment method must match unambiguous nonce evidence before sale', async (t) => {
  const catalogService = createFakeCatalogService({
    accounts: [
      createAccount('account-gbp', 'GBP', ['one_time'], {
        paymentMethods: ['card', 'paypal'],
      }),
    ],
  });
  const cases = [
    {
      name: 'different method',
      nonceDetails: { type: 'CreditCard', details: { cardType: 'Visa' } },
      actualPaymentMethod: 'card',
    },
    {
      name: 'conflicting evidence',
      nonceDetails: {
        type: 'PayPalAccount',
        details: { cardType: 'Visa', payerInfo: {} },
      },
      actualPaymentMethod: null,
    },
  ];

  for (const fixture of cases) {
    await t.test(fixture.name, async () => {
      await withHarness({
        catalogService,
        nonceDetails: fixture.nonceDetails,
      }, async ({ post, calls, store }) => {
        const response = await post('/payments/one-time', {
          currency: 'GBP',
          paymentType: 'one_time',
          paymentMethod: 'paypal',
          amount: '19.00',
          paymentMethodNonce: 'spoofed-nonce-secret',
        });

        assert.equal(response.status, 422);
        assert.equal(response.body.error.code, 'PAYMENT_METHOD_MISMATCH');
        assert.equal(response.body.retrySafe, true);
        assert.equal(
          response.body.paymentMethodVerification.actualPaymentMethod,
          fixture.actualPaymentMethod
        );
        assert.equal(calls.nonceInspection.length, 1);
        assert.deepEqual(calls.sale, []);
        assertNoSensitiveOutput(response.text, ['spoofed-nonce-secret']);
      });
    });
  }
});

test('nonce inspection outage is explicitly retry-safe because no sale was requested', async () => {
  await withHarness({ nonceError: new Error('Sandbox unavailable') }, async ({
    post,
    calls,
  }) => {
    const response = await post('/payments/one-time', {
      currency: 'GBP',
      paymentType: 'one_time',
      paymentMethod: 'card',
      amount: '19.00',
      paymentMethodNonce: 'opaque-nonce-secret',
    });

    assert.equal(response.status, 502);
    assert.equal(response.body.error.code, 'PAYMENT_METHOD_INSPECTION_FAILED');
    assert.equal(response.body.retrySafe, true);
    assert.equal(calls.nonceInspection.length, 1);
    assert.deepEqual(calls.sale, []);
    assertNoSensitiveOutput(response.text, ['opaque-nonce-secret']);
  });
});
