'use strict';

// Route preview, catalog availability and client-token API. Routes are
// resolved before any gateway call, and the route audit event is written
// first.
// Shared setup is in test/support/api-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAccount,
  DEFAULT_ACCOUNTS,
  createFakeCatalogService,
  withHarness,
  assertNoSensitiveOutput,
} = require('./support/api-harness');

test('route preview explains a supported route and an explicit JPY no-route without calling Braintree', async () => {
  await withHarness({}, async ({ post, calls, store }) => {
    const supported = await post('/route-preview', {
      scenarioId: 'gbp-one-time',
      currency: 'gbp',
      paymentType: 'one-time',
      merchantAccountId: 'browser-cannot-select-an-account',
    });

    assert.equal(supported.status, 200);
    assert.equal(supported.body.success, true);
    assert.deepEqual(supported.body.request, {
      scenarioId: 'gbp-one-time',
      currency: 'GBP',
      paymentType: 'one_time',
      paymentMethod: 'card',
      transactionMode: 'submit_for_settlement',
      expectedOutcome: 'approved',
    });
    assert.equal(supported.body.route.matched, true);
    assert.equal(supported.body.route.account.merchantAccountId, 'account-gbp');
    assert.equal(supported.body.route.trace.length, 4);

    const unsupported = await post('/route-preview', {
      scenarioId: 'jpy-no-route',
      currency: 'JPY',
      paymentType: 'one_time',
    });

    assert.equal(unsupported.status, 200);
    assert.equal(unsupported.body.success, true);
    assert.equal(unsupported.body.route.matched, false);
    assert.equal(unsupported.body.route.account, null);
    assert.match(unsupported.body.route.reason, /No active merchant account.*JPY/);
    assert.ok(unsupported.body.route.trace.every((entry) => entry.result === 'skipped'));
    assert.deepEqual(calls, { clientToken: [], sale: [] });
    assert.equal(store.events.length, 2);
    assert.deepEqual(
      store.events.map((event) => event.outcome),
      ['matched', 'no_route']
    );
  });
});

test('an unavailable discovered catalog blocks every routing endpoint before the gateway is called', async () => {
  const catalogService = createFakeCatalogService({
    status: 'failed',
    accounts: [],
    error: {
      code: 'MERCHANT_ACCOUNT_DISCOVERY_FAILED',
      message: 'Merchant account discovery is unavailable in this test.',
    },
  });

  await withHarness({ catalogService }, async ({ post, calls, store }) => {
    const requests = [
      ['/route-preview', {
        scenarioId: 'gbp-one-time',
        currency: 'GBP',
        paymentType: 'one_time',
      }],
      ['/client-token', {
        scenarioId: 'gbp-one-time',
        currency: 'GBP',
        paymentType: 'one_time',
      }],
      ['/payments/one-time', {
        scenarioId: 'gbp-one-time',
        currency: 'GBP',
        paymentType: 'one_time',
        amount: '19.00',
        paymentMethodNonce: 'fake-valid-nonce',
      }],
    ];

    for (const [path, body] of requests) {
      const response = await post(path, body);
      assert.equal(response.status, 503, path);
      assert.equal(response.body.error.code, 'CATALOG_UNAVAILABLE', path);
      assert.equal(response.body.catalog.status, 'failed', path);
      assertNoSensitiveOutput(response.text, ['fake-valid-nonce']);
    }

    assert.deepEqual(calls, { clientToken: [], sale: [] });
    assert.deepEqual(store.events, []);
  });
});

test('catalog refresh immediately replaces the routes used by later requests', async () => {
  const initialAccounts = [
    createAccount('old-gbp-account', 'GBP', ['one_time', 'recurring'], {
      isDefault: true,
    }),
  ];
  const refreshedAccounts = [
    createAccount('new-cad-account', 'CAD', ['one_time', 'recurring'], {
      isDefault: true,
    }),
  ];
  const catalogService = createFakeCatalogService({
    accounts: initialAccounts,
    refreshedAccounts,
  });

  await withHarness({ catalogService }, async ({ post, calls }) => {
    const before = await post('/route-preview', {
      scenarioId: 'gbp-before-refresh',
      currency: 'GBP',
      paymentType: 'one_time',
    });
    assert.equal(before.body.route.account.merchantAccountId, 'old-gbp-account');

    const refreshed = await post('/catalog/refresh', {});
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.body.success, true);
    assert.equal(refreshed.body.catalog.accountCount, 1);
    assert.equal(
      refreshed.body.catalog.discoveredAt,
      '2026-10-15T10:05:00.000Z'
    );
    assert.equal(catalogService.calls.refresh, 1);

    const oldRoute = await post('/route-preview', {
      scenarioId: 'gbp-after-refresh',
      currency: 'GBP',
      paymentType: 'one_time',
    });
    assert.equal(oldRoute.body.route.matched, false);

    const newRoute = await post('/route-preview', {
      scenarioId: 'cad-after-refresh',
      currency: 'CAD',
      paymentType: 'one_time',
    });
    assert.equal(newRoute.body.route.matched, true);
    assert.equal(newRoute.body.route.account.merchantAccountId, 'new-cad-account');
    assert.deepEqual(calls, { clientToken: [], sale: [] });
  });
});

test('a failed catalog refresh clears routing availability and returns a safe error', async () => {
  const catalogService = createFakeCatalogService({
    refreshError: 'Sandbox discovery could not be completed.',
  });

  await withHarness({ catalogService }, async ({ post, calls }) => {
    const response = await post('/catalog/refresh', {});

    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, 'CATALOG_UNAVAILABLE');
    assert.equal(response.body.catalog.status, 'failed');
    assert.equal(catalogService.calls.refresh, 1);

    const laterPreview = await post('/route-preview', {
      scenarioId: 'gbp-after-failed-refresh',
      currency: 'GBP',
      paymentType: 'one_time',
    });
    assert.equal(laterPreview.status, 503);
    assert.equal(laterPreview.body.error.code, 'CATALOG_UNAVAILABLE');
    assert.deepEqual(calls, { clientToken: [], sale: [] });
  });
});

test('route preview replaces untrusted scenario identifiers instead of echoing opaque secrets', async () => {
  const opaqueValue = 'privateKey-secret-that-must-not-be-stored';

  await withHarness({}, async ({ post, store }) => {
    const response = await post('/route-preview', {
      scenarioId: opaqueValue,
      currency: 'GBP',
      paymentType: 'one_time',
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.request.scenarioId, 'manual');
    assert.equal(response.text.includes(opaqueValue), false);
    assert.equal(JSON.stringify(store.events).includes(opaqueValue), false);
  });
});

test('client token generation uses the routed account for one-time and recurring checkout', async () => {
  await withHarness({}, async ({ post, calls, store }) => {
    const oneTime = await post('/client-token', {
      scenarioId: 'eur-one-time',
      currency: 'EUR',
      paymentType: 'one_time',
      merchantAccountId: 'browser-cannot-select-an-account',
      clientToken: 'browser-supplied-token',
    });

    assert.equal(oneTime.status, 200);
    assert.equal(oneTime.body.clientToken, 'server-generated-client-token');
    assert.equal(oneTime.body.route.account.merchantAccountId, 'account-eur');
    assert.equal(Object.hasOwn(oneTime.body.request, 'merchantAccountId'), false);
    assert.equal(Object.hasOwn(oneTime.body.request, 'clientToken'), false);
    assert.deepEqual(calls.clientToken, [{ merchantAccountId: 'account-eur' }]);
    assert.equal(oneTime.text.includes('browser-supplied-token'), false);

    const recurring = await post('/client-token', {
      scenarioId: 'usd-subscription',
      currency: 'USD',
      paymentType: 'recurring',
    });

    assert.equal(recurring.status, 200);
    assert.equal(recurring.body.success, true);
    assert.equal(recurring.body.route.account.merchantAccountId, 'account-usd-recurring');
    assert.equal(recurring.body.clientToken, 'server-generated-client-token');
    assert.deepEqual(calls.clientToken, [
      { merchantAccountId: 'account-eur' },
      { merchantAccountId: 'account-usd-recurring' },
    ]);

    const unsupported = await post('/client-token', {
      scenarioId: 'jpy-client-token-attempt',
      currency: 'JPY',
      paymentType: 'one_time',
      merchantAccountId: 'browser-cannot-select-an-account',
    });

    assert.equal(unsupported.status, 422);
    assert.equal(unsupported.body.error.code, 'NO_ROUTE');
    assert.equal(unsupported.body.route.matched, false);
    assert.deepEqual(calls.clientToken, [
      { merchantAccountId: 'account-eur' },
      { merchantAccountId: 'account-usd-recurring' },
    ]);
    assert.deepEqual(calls.sale, []);
    assert.equal(store.events.length, 3);
  });
});

test('payment method availability is enforced after routing without changing the selected account', async () => {
  const paypalAccounts = DEFAULT_ACCOUNTS.map((account) => ({
    ...structuredClone(account),
    paymentMethods: ['card', 'paypal'],
  }));
  const paypalCatalog = createFakeCatalogService({ accounts: paypalAccounts });

  await withHarness({ catalogService: paypalCatalog }, async ({ post, calls }) => {
    const card = await post('/route-preview', {
      currency: 'GBP',
      paymentType: 'one_time',
      paymentMethod: 'card',
    });
    const paypal = await post('/route-preview', {
      currency: 'GBP',
      paymentType: 'one_time',
      paymentMethod: 'paypal',
    });

    assert.equal(card.status, 200);
    assert.equal(paypal.status, 200);
    assert.equal(card.body.route.account.merchantAccountId, 'account-gbp');
    assert.equal(paypal.body.route.account.merchantAccountId, 'account-gbp');
    assert.equal(paypal.body.request.paymentMethod, 'paypal');
    assert.deepEqual(calls, { clientToken: [], sale: [] });
  });

  await withHarness({}, async ({ post, calls }) => {
    for (const path of ['/route-preview', '/client-token', '/payments/one-time']) {
      const response = await post(path, {
        currency: 'GBP',
        paymentType: 'one_time',
        paymentMethod: 'paypal',
        amount: '19.00',
        paymentMethodNonce: 'paypal-nonce-secret',
      });

      assert.equal(response.status, 422, path);
      assert.equal(response.body.error.code, 'PAYMENT_METHOD_UNAVAILABLE', path);
      assertNoSensitiveOutput(response.text, ['paypal-nonce-secret']);
    }
    assert.deepEqual(calls, { clientToken: [], sale: [] });
    assert.deepEqual(calls.nonceInspection, []);
  });
});

test('client-token audit failure stops before Braintree and is not reported as a gateway error', async () => {
  const store = {
    append() {
      throw new Error('disk unavailable');
    },
  };

  await withHarness({ store }, async ({ post, calls }) => {
    const response = await post('/client-token', {
      scenarioId: 'eur-one-time',
      currency: 'EUR',
      paymentType: 'one_time',
    });

    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, 'AUDIT_PERSISTENCE_FAILED');
    assert.equal(response.body.audit.persisted, false);
    assert.equal(response.body.route.account.merchantAccountId, 'account-eur');
    assert.match(response.body.error.message, /No client authorization was requested/i);
    assert.deepEqual(calls, { clientToken: [], sale: [] });
  });
});

test('payment route audit failure stops before Braintree and returns an explicit persistence error', async () => {
  const store = {
    append() {
      throw new Error('disk unavailable');
    },
  };

  await withHarness({ store }, async ({ post, calls }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'gbp-one-time',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '19.00',
      paymentMethodNonce: 'fake-valid-nonce',
    });

    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, 'AUDIT_PERSISTENCE_FAILED');
    assert.equal(response.body.audit.persisted, false);
    assert.match(response.body.error.message, /No payment was requested/i);
    assert.deepEqual(calls, { clientToken: [], sale: [] });
    assertNoSensitiveOutput(response.text, ['fake-valid-nonce']);
  });
});
