'use strict';

// Payment runner tests for one payment attempt (payments/payment-attempt.js): focus after a run,
// preview gating, unconfirmed outcomes and client-side errors.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClientHarness, waitFor } = require('./support/payments-client-harness');

test('finishing a payment moves focus to the result when focus was lost', async () => {
  const { calls, elements, document } = createClientHarness('authorized');
  await waitFor(() => calls.hostedFields === 1);

  // Disabling the run button drops focus; the harness models that as no focused element.
  document.activeElement = null;
  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(elements['checkout-status'].focusCount, 1);
  assert.equal(elements['inspector-state'].textContent, 'Authorised');
  assert.equal(elements['inspector-state-glyph'].textContent, '✓');
});

test('finishing a payment leaves focus alone when the presenter has moved to another control', async () => {
  const { calls, elements, document } = createClientHarness('authorized');
  await waitFor(() => calls.hostedFields === 1);

  document.activeElement = elements.amount;
  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(elements['checkout-status'].focusCount, undefined);
});

test('route mismatch blocks implicit resubmission until Hosted Fields is rebuilt by a fresh preview', async () => {
  const { calls, elements } = createClientHarness('route-mismatch');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);
  assert.equal(elements['preview-route'].hidden, true, 'Check again stays hidden while the route is fresh');

  await elements['demo-payment-form'].dispatch('submit');
  assert.equal(calls.payment, 1);
  assert.equal(elements['run-payment'].disabled, true);
  assert.match(elements['checkout-status'].textContent, /Do not retry/i);
  assert.equal(elements['preview-route'].hidden, false, 'Check again appears when a fresh check is required');

  await elements['demo-payment-form'].dispatch('submit');
  assert.equal(calls.payment, 1);
  assert.match(elements['checkout-status'].textContent, /Check the payment again/i);

  await elements['preview-route'].dispatch('click');
  assert.equal(calls.hostedFields, 2);
  assert.equal(elements['run-payment'].disabled, false);
  assert.equal(elements['preview-route'].hidden, true, 'Check again hides once the fresh check succeeds');
});

test('ambiguous or unaudited payment outcomes require a fresh preview before resubmission', async (t) => {
  for (const outcome of ['gateway-error', 'network-error', 'audit-warning']) {
    await t.test(outcome, async () => {
      const { calls, elements } = createClientHarness(outcome);
      await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

      await elements['demo-payment-form'].dispatch('submit');
      assert.equal(calls.payment, 1);
      assert.equal(elements['run-payment'].disabled, true);
      assert.match(elements['checkout-status'].textContent, /Do not retry/i);

      await elements['demo-payment-form'].dispatch('submit');
      assert.equal(calls.payment, 1);
    });
  }
});

test('a pre-sale inspection outage stays safely retryable without rebuilding the route', async () => {
  const { calls, elements } = createClientHarness('inspection-unavailable');
  await waitFor(() => calls.hostedFields === 1);

  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(calls.payment, 1);
  assert.match(elements['checkout-status'].textContent, /No transaction was requested/);
  assert.doesNotMatch(elements['checkout-status'].textContent, /Do not retry/);
  assert.equal(elements['run-payment'].disabled, false);

  await elements['demo-payment-form'].dispatch('submit');
  assert.equal(calls.payment, 2);
});

test('authorize-only is included in request state and reports an authorization distinctly', async () => {
  const presets = [
    { scenarioId: 'gbp-authorize-capture', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'authorize_only', expectedOutcome: 'approved', paymentMethod: 'card' },
  ];
  const { calls, elements, presets: [authorise] } = createClientHarness('authorized', { presets });
  await waitFor(() => calls.hostedFields === 1);

  await authorise.dispatch('click');
  await waitFor(() => calls.hostedFields === 2);
  assert.match(elements['run-payment-label'].textContent, /authorise/i);

  await elements['demo-payment-form'].dispatch('submit');
  const paymentRequest = calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(paymentRequest.body.transactionMode, 'authorize_only');
  assert.equal(elements['inspector-state'].textContent, 'Authorised');
  assert.match(elements['checkout-status'].textContent, /Authorised, not yet captured/i);
});
