'use strict';

// Payment runner tests for the route check, the merchant-account catalog, presets and the form
// controls (payments/route-preview.js, catalog.js, presets.js and form-controls.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClientHarness, choosePaymentType, waitFor } = require('./support/payments-client-harness');

test('currency changes apply discovered precision, range, symbol, and fixed demo amount', async () => {
  const { calls, elements } = createClientHarness('route-mismatch');
  await waitFor(() => calls.hostedFields === 1);

  elements.currency.value = 'JPY';
  await elements.currency.dispatch('change');

  assert.equal(elements.amount.min, '1');
  assert.equal(elements.amount.max, '1999');
  assert.equal(elements.amount.step, '1');
  assert.equal(elements.amount.value, '237');
  assert.equal(elements['currency-prefix'].textContent, '¥');
  assert.equal(elements['demo-rate'].textContent, '1 GBP = 191 JPY');
  assert.equal(elements.amount.attributes.get('inputmode'), 'numeric');
  assert.equal(calls.preview, 2);
});

test('sandbox failure choices lock the exact per-currency trigger amount and are labelled as non-FX', async () => {
  const { calls, elements } = createClientHarness('expected-decline');
  await waitFor(() => calls.hostedFields === 1);

  elements['expected-outcome'].value = 'processor_declined';
  await elements['expected-outcome'].dispatch('change');

  assert.equal(elements.amount.value, '2001.00');
  assert.equal(elements.amount.min, '2001.00');
  assert.equal(elements.amount.max, '2001.00');
  assert.equal(elements.amount.readOnly, true);
  assert.match(elements['demo-rate'].textContent, /fixed Sandbox test amount/);
  assert.match(elements['run-payment-label'].textContent, /bank decline/i);

  elements.currency.value = 'JPY';
  await elements.currency.dispatch('change');
  assert.equal(elements.amount.value, '2001');
  assert.equal(elements.amount.step, '1');

  elements.currency.value = 'GBP';
  await elements.currency.dispatch('change');
  await elements['demo-payment-form'].dispatch('submit');

  const paymentRequest = calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(paymentRequest.body.expectedOutcome, 'processor_declined');
  assert.equal(paymentRequest.body.amount, '2001.00');
  assert.match(elements['checkout-status'].textContent, /as planned/i);
  assert.match(elements['checkout-status'].textContent, /No payment was approved/i);

  elements['expected-outcome'].value = 'approved';
  await elements['expected-outcome'].dispatch('change');
  assert.equal(elements.amount.value, '10.00');
  assert.equal(elements.amount.readOnly, false);
  assert.equal(elements['demo-rate'].textContent, '1 GBP = 1 GBP');
});

test('an unavailable catalog at page load disables the runner without making an automatic API call', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    catalogAvailable: false,
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(calls.preview, 0);
  assert.equal(calls.token, 0);
  assert.equal(elements.currency.disabled, true);
  assert.equal(elements['payment-type-recurring'].disabled, true);
  assert.equal(elements['preview-route'].disabled, true);
  assert.equal(elements['run-payment'].disabled, true);
  assert.match(elements['checkout-status'].textContent, /isn't reachable/i);
  assert.equal(elements['inspector-state'].textContent, 'Unavailable');
});

test('a CATALOG_UNAVAILABLE preview response fails closed before token setup', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    catalogUnavailableAt: 'preview',
  });

  await waitFor(() => elements['inspector-state'].textContent === 'Unavailable');

  assert.equal(calls.preview, 1);
  assert.equal(calls.token, 0);
  assert.equal(calls.hostedFields, 0);
  assert.equal(elements.currency.disabled, true);
  assert.equal(elements['preview-route'].disabled, true);
  assert.match(elements['checkout-status'].textContent, /discovery is unavailable/i);
});

test('catalog refresh posts to the discovery endpoint and reloads after success', async () => {
  const { calls, refreshButton, refreshStatus } = createClientHarness(
    'route-mismatch',
    { catalogAvailable: false }
  );

  await refreshButton.dispatch('click');

  assert.equal(calls.refresh, 1);
  assert.equal(calls.reload, 1);
  assert.match(refreshStatus.textContent, /Accounts reloaded/i);
  assert.equal(refreshButton.disabled, false);
});

test('a failed catalog refresh immediately invalidates stale routing and catalog UI', async () => {
  const {
    calls,
    elements,
    refreshButton,
    refreshStatus,
    staleCatalogContent,
  } = createClientHarness(
    'route-mismatch',
    { refreshOutcome: 'unavailable' }
  );
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);
  assert.match(elements['account-summary'].textContent, /GBP one-time account/);

  await refreshButton.dispatch('click');

  assert.equal(calls.refresh, 1);
  assert.equal(calls.reload, 0);
  assert.equal(elements.currency.disabled, true);
  assert.equal(elements['payment-type-recurring'].disabled, true);
  assert.equal(elements.amount.disabled, true);
  assert.equal(elements['preview-route'].disabled, true);
  assert.equal(elements['run-payment'].disabled, true);
  assert.equal(elements['account-summary'].textContent, 'No accounts loaded');
  assert.equal(elements['intent-summary'].textContent, '—');
  assert.equal(elements['inspector-state'].textContent, 'Unavailable');
  assert.ok(staleCatalogContent.every((element) => element.hidden));
  assert.match(elements['checkout-status'].textContent, /prior catalog was discarded/i);
  assert.match(refreshStatus.textContent, /prior catalog was discarded/i);
  assert.equal(refreshButton.disabled, false);
});

test('a refresh network failure also invalidates the current catalog presentation', async () => {
  const {
    calls,
    elements,
    refreshButton,
    refreshStatus,
    staleCatalogContent,
  } = createClientHarness(
    'route-mismatch',
    { refreshOutcome: 'network-error' }
  );
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await refreshButton.dispatch('click');

  assert.equal(calls.reload, 0);
  assert.equal(elements.currency.disabled, true);
  assert.equal(elements['run-payment'].disabled, true);
  assert.equal(elements['account-summary'].textContent, 'No accounts loaded');
  assert.equal(elements['inspector-state'].textContent, 'Unavailable');
  assert.ok(staleCatalogContent.every((element) => element.hidden));
  assert.match(elements['checkout-status'].textContent, /could not finish/i);
  assert.match(refreshStatus.textContent, /could not finish/i);
});

test('Card and PayPal setup stop when authorization returns a changed or missing route', async (t) => {
  const changes = {
    account: (route) => ({ ...route, account: { ...route.account, merchantAccountId: 'changed-account' } }),
    policy: (route) => ({ ...route, account: { ...route.account, threeDSecurePolicy: 'required' } }),
    currency: (route) => ({ ...route, intent: { ...route.intent, currency: 'JPY' } }),
    missing: () => null,
  };
  for (const method of ['card', 'paypal']) {
    for (const [change, transform] of Object.entries(changes)) {
      await t.test(`${method}: ${change}`, async () => {
        let changed = true;
        const harness = createClientHarness('authorized', {
          tokenRoute: (route, body) => changed && body.paymentMethod === method ? transform(route) : route,
        });
        if (method === 'paypal') {
          await waitFor(() => harness.calls.hostedFields === 1);
          harness.elements['payment-method-card'].checked = false;
          harness.elements['payment-method-paypal'].checked = true;
          await harness.elements['payment-method-paypal'].dispatch('change');
        }
        await waitFor(() => harness.elements['inspector-state'].textContent === 'Check again');
        assert.equal(harness.calls.clientCreates.length, method === 'card' ? 0 : 1);
        assert.equal(harness.calls.paypalCheckout, 0);
        assert.equal(harness.elements['run-payment'].disabled, true);
        await harness.elements['demo-payment-form'].dispatch('submit');
        assert.equal(harness.calls.payment, 0);
        assert.equal(harness.calls.recurringStart, 0);
        changed = false;
        await harness.elements['preview-route'].dispatch('click');
        await waitFor(() => method === 'card' ? harness.calls.hostedFields === 1 : harness.calls.paypalRenders === 1);
        assert.equal(harness.elements['run-payment'].disabled, false);
      });
    }
  }
});

test('presets: the purchase is the default, a PayPal preset selects PayPal, and a card preset switches back', async () => {
  const presets = [
    { scenarioId: 'gbp-one-time', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', paymentMethod: 'card' },
    { scenarioId: 'gbp-paypal', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', paymentMethod: 'paypal' },
  ];
  const harness = createClientHarness('route-mismatch', { presets, paymentMethods: ['card', 'paypal'] });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  const [purchase, paypal] = harness.presets;
  assert.equal(harness.elements['scenario-id'].value, 'gbp-one-time', 'the purchase is the default');

  await paypal.dispatch('click');
  await waitFor(() => harness.calls.paypalRenders >= 1);
  assert.equal(harness.elements['payment-method-paypal'].checked, true);
  assert.equal(harness.elements['payment-method-card'].checked, false);
  assert.equal(paypal.attributes.get('aria-pressed'), 'true');

  await purchase.dispatch('click');
  await waitFor(() => harness.calls.hostedFields >= 2);
  assert.equal(harness.elements['payment-method-card'].checked, true);
  assert.equal(harness.elements['payment-method-paypal'].checked, false);
  assert.equal(purchase.attributes.get('aria-pressed'), 'true');
});

test('a Braintree Subscription preset selects its plan and the recurring model', async () => {
  const presets = [
    { scenarioId: 'gbp-subscription', currency: 'GBP', paymentType: 'recurring', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', recurringModel: 'braintree_subscription', planId: 'gbp-monthly', paymentMethod: 'card' },
  ];
  const harness = createClientHarness('route-mismatch', { presets });
  await waitFor(() => harness.calls.hostedFields === 1);

  await harness.presets[0].dispatch('click');
  await waitFor(() => harness.elements['recurring-model'].value === 'braintree_subscription');
  assert.equal(harness.elements['plan-id'].value, 'gbp-monthly');
  assert.equal(harness.elements['payment-type-recurring'].checked, true);
});

test('choosing a preset puts its full description and exception chip beside Payment details', async () => {
  const presets = [
    { scenarioId: 'gbp-one-time', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', paymentMethod: 'card', subtitle: 'A one-time card payment in GBP.', chip: '' },
    { scenarioId: 'gbp-subscription', currency: 'GBP', paymentType: 'recurring', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', recurringModel: 'braintree_subscription', planId: 'gbp-monthly', paymentMethod: 'card', subtitle: 'Braintree runs the schedule · Plan UK monthly', chip: 'Plan available' },
  ];
  const harness = createClientHarness('route-mismatch', { presets });
  await waitFor(() => harness.calls.hostedFields === 1);
  const [purchase, subscription] = harness.presets;

  await subscription.dispatch('click');
  assert.equal(harness.elements['preset-summary'].textContent, 'Braintree runs the schedule · Plan UK monthly');
  assert.equal(harness.elements['preset-chip'].textContent, 'Plan available');
  assert.equal(harness.elements['preset-chip'].hidden, false);

  await purchase.dispatch('click');
  assert.equal(harness.elements['preset-summary'].textContent, 'A one-time card payment in GBP.');
  assert.equal(harness.elements['preset-chip'].hidden, true);

  // A manual change of currency leaves the presets, so the line returns to the default.
  await harness.elements['currency'].dispatch('change');
  assert.equal(harness.elements['preset-summary'].textContent, 'Routing picks the merchant account automatically.');
});

test('an authorise-then-capture preset uses the authorise-only gateway action', async () => {
  const presets = [
    { scenarioId: 'gbp-authorize-capture', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'authorize_only', expectedOutcome: 'approved', paymentMethod: 'card' },
  ];
  const harness = createClientHarness('route-mismatch', { presets });
  await waitFor(() => harness.calls.hostedFields === 1);

  await harness.presets[0].dispatch('click');
  await waitFor(() => !harness.elements['run-payment'].disabled);
  assert.equal(harness.elements['run-payment-label'].textContent, 'Check card and authorise');

  await harness.elements['demo-payment-form'].dispatch('submit');
  const paymentRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(paymentRequest.body.transactionMode, 'authorize_only');
});

test('one amount handler: a typed amount says "Amount updated." and keeps the proof reset', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);

  assert.equal(harness.elements.amount.listeners.get('input').length, 1);
  harness.elements.amount.value = '12.00';
  await harness.elements.amount.dispatch('input');
  assert.equal(harness.elements['checkout-status'].textContent, 'Amount updated.');
  assert.doesNotMatch(harness.elements['checkout-status'].textContent, /Amount changed/);
});

test('the routing reason names the currency and payment type, not the merchant account again', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);

  const reason = harness.elements['route-reason'].textContent;
  assert.equal(reason, 'This account takes GBP one-time payments. Your routing rules set this.');
  assert.doesNotMatch(reason, /Routed to|because|UK Store/);

  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.elements['route-reason'].textContent.includes('recurring'));
  assert.equal(harness.elements['route-reason'].textContent, 'This account takes GBP recurring payments. Your routing rules set this.');
});

test('an automatic route shows the server reason without claiming a routing rule set it', async () => {
  const harness = createClientHarness('authorized', {
    routeReason: 'UK Store – GBP takes GBP one-time payments. Matched automatically: the only active GBP account.',
  });
  await waitFor(() => harness.calls.hostedFields === 1);

  const reason = harness.elements['route-reason'].textContent;
  assert.equal(
    reason,
    'This account takes GBP one-time payments. Matched automatically: the only active GBP account.'
  );
  assert.doesNotMatch(reason, /routing rules/);
});

test('a matched route with a blank server reason falls back to the one-line headline', async () => {
  const harness = createClientHarness('authorized', { routeReason: '   ' });
  await waitFor(() => harness.calls.hostedFields === 1);

  assert.equal(harness.elements['route-reason'].textContent, 'GBP one-time payments go to this account.');
});
