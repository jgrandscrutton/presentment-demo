'use strict';

// One-time payment API: the server-side 3D Secure gate, its optional and
// required policies, and the proof checked on the returned transaction.
// Shared setup is in test/support/api-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createApiRouter } = require('../routes/api');
const { createGatewayClient } = require('../lib/braintree/gateway');
const {
  createAccount,
  createFakeCatalogService,
  createFakeStore,
  invokePost,
  withHarness,
  assertNoSensitiveOutput,
} = require('./support/api-harness');

test('optional routes preserve gateway 3D Secure defaults for a failed-authentication nonce', async () => {
  const catalogService = createFakeCatalogService();
  catalogService.assertMerchantAccountId = (merchantAccountId) => {
    assert.equal(merchantAccountId, 'account-usd-sale');
    return merchantAccountId;
  };
  const threeDSecureInfo = {
    status: 'authenticate_frictionless_failed',
    liabilityShiftPossible: false,
    liabilityShifted: false,
  };
  const saleRequests = [];
  const gatewayClient = createGatewayClient({
    clientToken: {
      async generate() {
        throw new Error('This payment must not generate a new client token.');
      },
    },
    paymentMethodNonce: {
      async find() {
        return { type: 'CreditCard', threeDSecureInfo };
      },
    },
    transaction: {
      async sale(request) {
        saleRequests.push(structuredClone(request));
        return {
          success: false,
          transaction: {
            id: 'txn-three-d-secure-rejected',
            status: 'gateway_rejected',
            gatewayRejectionReason: 'three_d_secure',
            merchantAccountId: request.merchantAccountId,
            currencyIsoCode: 'USD',
            amount: request.amount,
            paymentInstrumentType: 'credit_card',
            threeDSecureInfo,
          },
        };
      },
    },
  }, { catalogService });
  const store = createFakeStore();
  const router = createApiRouter({
    gatewayClient,
    catalogService,
    store,
    logger: { error() {} },
    merchantId: 'sandbox_merchant',
  });

  const response = await invokePost(router, '/payments/one-time', {
    currency: 'USD',
    paymentType: 'one_time',
    paymentMethod: 'card',
    amount: '19.00',
    paymentMethodNonce: 'failed-authentication-nonce',
    threeDSecureRequired: false,
  });

  assert.equal(saleRequests.length, 1);
  assert.deepEqual(saleRequests[0].options, { submitForSettlement: true });
  assert.equal(response.body.paymentApproved, false);
  assert.equal(response.body.demoOutcome.actual, 'gateway_rejected');
  assert.equal(response.body.braintreeResult.transaction.gatewayRejectionReason, 'three_d_secure');
  assert.equal(store.events.at(-1).liabilityShifted, false);
  assertNoSensitiveOutput(response.text, ['failed-authentication-nonce']);
});

test('required 3D Secure blocks missing or failed authentication before sale', async (t) => {
  const catalogService = createFakeCatalogService({
    accounts: [
      createAccount('account-eur', 'EUR', ['one_time'], {
        isDefault: true,
        threeDSecurePolicy: 'required',
      }),
    ],
  });
  const cases = [
    {
      name: 'missing authentication',
      nonceDetails: { type: 'CreditCard', details: { cardType: 'Visa' } },
      code: 'THREE_D_SECURE_REQUIRED',
      performed: false,
    },
    {
      name: 'authentication without liability shift',
      nonceDetails: {
        type: 'CreditCard',
        details: { cardType: 'Visa' },
        threeDSecureInfo: {
          status: 'authenticate_rejected',
          liabilityShiftPossible: true,
          liabilityShifted: false,
        },
      },
      code: 'THREE_D_SECURE_AUTHENTICATION_FAILED',
      performed: true,
    },
  ];

  for (const fixture of cases) {
    await t.test(fixture.name, async () => {
      await withHarness({
        catalogService,
        nonceDetails: fixture.nonceDetails,
      }, async ({ post, calls, store }) => {
        const response = await post('/payments/one-time', {
          currency: 'EUR',
          paymentType: 'one_time',
          amount: '19.00',
          paymentMethodNonce: 'required-three-d-secure-nonce',
          threeDSecurePolicy: 'optional',
        });

        assert.equal(response.status, 422);
        assert.equal(response.body.error.code, fixture.code);
        assert.equal(response.body.retrySafe, true);
        assert.equal(response.body.route.account.threeDSecurePolicy, 'required');
        assert.equal(response.body.threeDSecureVerification.passed, false);
        assert.equal(
          response.body.threeDSecureVerification.performed,
          fixture.performed
        );
        assert.equal(calls.nonceInspection.length, 1);
        assert.deepEqual(calls.sale, []);
        assert.equal(store.events.at(-1).type, 'three_d_secure');
        assert.equal(store.events.at(-1).stage, 6);
        assert.equal(store.events.at(-1).outcome, 'blocked');
        assert.equal(
          store.events.at(-1).threeDSecureStatus,
          fixture.nonceDetails.threeDSecureInfo?.status ?? null
        );
        assertNoSensitiveOutput(response.text, ['required-three-d-secure-nonce']);
      });
    });
  }
});

test('required 3D Secure proof is enforced before sale and verified on the transaction', async () => {
  const catalogService = createFakeCatalogService({
    accounts: [
      createAccount('account-eur', 'EUR', ['one_time'], {
        isDefault: true,
        threeDSecurePolicy: 'required',
      }),
    ],
  });
  const threeDSecureInfo = {
    status: 'authenticate_successful',
    liabilityShiftPossible: true,
    liabilityShifted: true,
  };

  await withHarness({
    catalogService,
    nonceDetails: {
      type: 'CreditCard',
      details: { cardType: 'Visa' },
      threeDSecureInfo,
    },
    saleResult(request) {
      return {
        success: true,
        transaction: {
          id: 'txn-three-d-secure',
          status: 'submitted_for_settlement',
          amount: request.amount,
          currencyIsoCode: 'EUR',
          merchantAccountId: request.merchantAccountId,
          paymentInstrumentType: 'credit_card',
          threeDSecureInfo: {
            ...threeDSecureInfo,
            cavv: 'secret-cavv',
          },
        },
      };
    },
  }, async ({ post, calls, store }) => {
    const response = await post('/payments/one-time', {
      currency: 'EUR',
      paymentType: 'one_time',
      amount: '19.00',
      paymentMethodNonce: 'authenticated-nonce-secret',
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.deepEqual(response.body.threeDSecureVerification, {
      passed: true,
      applicable: true,
      required: true,
      performed: true,
      policy: 'required',
      ...threeDSecureInfo,
      explanation:
        'Braintree confirmed the required bank check and a liability shift for fraud chargebacks.',
    });
    assert.equal(calls.sale[0].threeDSecureRequired, true);
    assert.deepEqual(
      response.body.braintreeResult.transaction.threeDSecureInfo,
      threeDSecureInfo
    );
    assert.equal(store.events.at(-1).threeDSecurePolicy, 'required');
    assert.equal(store.events.at(-1).liabilityShifted, true);
    assertNoSensitiveOutput(response.text, [
      'authenticated-nonce-secret',
      'secret-cavv',
    ]);
  });
});

test('required 3D Secure fails closed when the returned transaction loses authentication proof', async () => {
  const catalogService = createFakeCatalogService({
    accounts: [
      createAccount('account-eur', 'EUR', ['one_time'], {
        isDefault: true,
        threeDSecurePolicy: 'required',
      }),
    ],
  });
  const nonceThreeDSecureInfo = {
    status: 'authenticate_successful',
    liabilityShiftPossible: true,
    liabilityShifted: true,
  };

  await withHarness({
    catalogService,
    nonceDetails: {
      type: 'CreditCard',
      details: { cardType: 'Visa' },
      threeDSecureInfo: nonceThreeDSecureInfo,
    },
    saleResult: {
      success: true,
      transaction: {
        id: 'txn-missing-three-d-secure-proof',
        status: 'submitted_for_settlement',
        amount: '19.00',
        currencyIsoCode: 'EUR',
        merchantAccountId: 'account-eur',
        paymentInstrumentType: 'credit_card',
      },
    },
  }, async ({ post, calls, store }) => {
    const response = await post('/payments/one-time', {
      currency: 'EUR',
      paymentType: 'one_time',
      amount: '19.00',
      paymentMethodNonce: 'authenticated-nonce',
    });

    assert.equal(response.status, 502);
    assert.equal(response.body.error.code, 'THREE_D_SECURE_VERIFICATION_FAILED');
    assert.equal(response.body.retrySafe, false);
    assert.equal(response.body.threeDSecureVerification.performed, false);
    assert.equal(response.body.threeDSecureVerification.status, null);
    assert.equal(calls.sale.length, 1);
    assert.equal(store.events.at(-1).verified, false);
  });
});
