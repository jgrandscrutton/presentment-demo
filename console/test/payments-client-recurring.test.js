'use strict';

// Payment runner tests for recurring billing (payments/recurring.js): the saved first payment, the
// Vault and subscription flows, the follow-up actions and their refusals.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClientHarness, choosePaymentType, waitFor, choosePayPal, fundingSourcesOf, savePayPalForVault, vaultOneTimeRequestFor } = require('./support/payments-client-harness');

test('recurring PayPal stays approved-only and gets no Pay Later button or message', async () => {
  const harness = createClientHarness('route-mismatch');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);

  assert.equal(harness.elements['expected-outcome'].value, 'approved');
  assert.equal(harness.elements['expected-outcome'].disabled, true);
  assert.deepEqual(fundingSourcesOf(harness), ['paypal']);
  assert.equal(harness.calls.paypalPayLaterRenders, 0);
  assert.equal(harness.calls.paypalMessageRenders.length, 0);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.calls.paypalLoadOptions.at(-1)['enable-funding'], undefined);
  assert.equal(harness.calls.paypalLoadOptions.at(-1).components, undefined);
  assert.equal(harness.calls.paypalLoadOptions.at(-1)['buyer-country'], 'GB');
});

test('the PayPal vault flow uses a billing agreement and offers a one-time charge that needs device data', async () => {
  const harness = createClientHarness('route-mismatch');
  await waitFor(() => harness.calls.hostedFields === 1);

  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);

  assert.equal(harness.calls.paypalLoadOptions.at(-1).vault, true);
  assert.equal(harness.calls.paypalLoadOptions.at(-1).intent, 'tokenize');
  assert.equal(
    typeof harness.calls.paypalButtonConfig.createBillingAgreement,
    'function'
  );
  assert.equal(harness.calls.paypalButtonConfig.createOrder, undefined);

  await harness.calls.paypalButtonConfig.createBillingAgreement();
  assert.deepEqual(harness.calls.paypalCreates.at(-1), {
    flow: 'vault',
    billingAgreementDescription: 'Merchant & Co. Sandbox recurring billing agreement',
  });
  await harness.calls.paypalButtonConfig.onApprove({
    billingToken: 'sandbox-billing-token',
  });

  const startRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/recurring/start'
  );
  assert.equal(startRequest.body.paymentMethod, 'paypal');
  assert.equal(startRequest.body.nonce, 'test-paypal-payment-method-reference');
  assert.equal(harness.elements['run-vault-one-time'].hidden, false);
  assert.match(
    harness.elements['run-vault-one-time'].textContent,
    /one-time payment with this PayPal account/
  );
  assert.match(
    harness.elements['recurring-action-status'].textContent,
    /PayPal account is saved/i
  );
});

test('a saved PayPal account one-time charge sends its device data with the request', async () => {
  const harness = createClientHarness('route-mismatch', {
    vaultOneTimeNeedsDeviceData: true,
    deviceData: 'device-data-vault',
  });
  await savePayPalForVault(harness);

  await harness.elements['run-vault-one-time'].dispatch('click');
  await waitFor(() => harness.calls.vaultOneTime === 1);

  const tokenRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/client-token' &&
      request.body?.paymentType === 'one_time' &&
      request.body?.paymentMethod === 'paypal'
  );
  assert.ok(tokenRequest, 'device data is collected with a one-time PayPal client token');
  const oneTimeRequest = vaultOneTimeRequestFor(harness);
  assert.equal(oneTimeRequest.method, 'POST');
  assert.deepEqual(oneTimeRequest.body, { deviceData: 'device-data-vault' });
});

test('when the PayPal device-data token fails, the one-time request has no device data and the server refusal is shown', async () => {
  const harness = createClientHarness('route-mismatch', {
    vaultOneTimeNeedsDeviceData: true,
    paypalOneTimeTokenFails: true,
  });
  await savePayPalForVault(harness);

  await harness.elements['run-vault-one-time'].dispatch('click');
  await waitFor(() => harness.calls.vaultOneTime === 1);

  const oneTimeRequest = vaultOneTimeRequestFor(harness);
  assert.equal(oneTimeRequest.body, null, 'no deviceData field is sent');
  await waitFor(() => /device-data collection/.test(harness.elements['recurring-action-status'].textContent));
  assert.match(
    harness.elements['recurring-action-status'].textContent,
    /does not run a non-recurring PayPal vault charge without device-data collection/
  );
});

test('a recurring refusal shows a plain message without its raw detail', async () => {
  const harness = createClientHarness('authorized', {
    recurringStartFailure: {
      success: false,
      error: {
        code: 'PLAN_NOT_FOUND',
        message: 'That subscription plan is not available any more. Refresh the page and choose a plan again.',
        technicalDetail: 'Subscription plan smoke-jpy-monthly is not available in the current catalog.',
      },
      retrySafe: true,
    },
  });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2);

  await harness.elements['demo-payment-form'].dispatch('submit');

  const status = harness.elements['checkout-status'];
  assert.match(status.textContent, /not available any more/);
  assert.doesNotMatch(status.textContent, /smoke-jpy-monthly/);
});

test('Model A vaults once, starts the first cycle, and follows up using only the audit event path', async () => {
  const presets = [
    { scenarioId: 'gbp-authorize-capture', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'authorize_only', expectedOutcome: 'approved', paymentMethod: 'card' },
  ];
  const { calls, elements, presets: [authorise] } = createClientHarness('route-mismatch', { presets });
  await waitFor(() => calls.hostedFields === 1);

  await authorise.dispatch('click');
  await waitFor(() => calls.hostedFields === 2);
  elements['expected-outcome'].value = 'processor_declined';
  elements.amount.value = '2001.00';
  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 3 && !elements['run-payment'].disabled);

  assert.equal(elements['expected-outcome'].value, 'approved');
  assert.equal(elements['expected-outcome'].disabled, true);
  assert.equal(elements.amount.value, '10.00');
  assert.equal(elements['recurring-options'].hidden, false);
  assert.equal(elements['recurring-notice'].hidden, false);
  assert.equal(elements['merchant-managed-copy'].hidden, false);
  assert.equal(elements['braintree-subscription-copy'].hidden, true);
  assert.match(elements['run-payment-label'].textContent, /take first payment/i);

  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(calls.payment, 0);
  assert.equal(calls.recurringStart, 1);
  const startRequest = calls.requests.findLast(
    (request) => request.url === '/api/demo/recurring/start'
  );
  assert.equal(startRequest.method, 'POST');
  assert.equal(startRequest.body.paymentType, 'recurring');
  assert.equal(startRequest.body.amount, '10.00');
  assert.equal(startRequest.body.transactionMode, 'submit_for_settlement');
  assert.equal(startRequest.body.expectedOutcome, 'approved');
  assert.equal(startRequest.body.recurringModel, 'merchant_managed');
  assert.equal(startRequest.body.planId, null);
  assert.equal(startRequest.body.nonce, 'three-d-secure-upgraded-reference');
  assert.equal(Object.hasOwn(startRequest.body, 'paymentMethodNonce'), false);
  assert.equal(Object.hasOwn(startRequest.body, 'merchantAccountId'), false);
  assert.equal(Object.hasOwn(startRequest.body, 'customerId'), false);
  assert.equal(elements['recurring-actions'].hidden, false);
  assert.equal(elements['run-next-cycle'].hidden, false);
  assert.equal(elements['run-vault-one-time'].hidden, false);
  assert.equal(elements['refresh-subscription'].hidden, true);
  assert.equal(elements['cancel-subscription'].hidden, true);
  assert.equal(elements['recurring-model-proof'].textContent, 'You run the billing schedule');
  assert.equal(elements['transaction-source-proof'].textContent, 'First payment of a recurring series, with the customer present');

  await elements['run-next-cycle'].dispatch('click');
  assert.equal(calls.nextCycle, 1);
  assert.equal(elements['transaction-source-proof'].textContent, 'Repeat recurring charge, without the customer present');
  assert.equal(elements['inspector-state'].textContent, 'Next cycle paid');

  await elements['run-vault-one-time'].dispatch('click');
  assert.equal(calls.vaultOneTime, 1);
  assert.equal(elements['inspector-state'].textContent, 'Same card, other account');

  const actionRequests = calls.requests.filter((request) =>
    request.url.startsWith('/api/demo/recurring/events/recurring-event-1/')
  );
  assert.deepEqual(
    actionRequests.map(({ url, method, body }) => ({ url, method, body })),
    [
      {
        url: '/api/demo/recurring/events/recurring-event-1/next-cycle',
        method: 'POST',
        body: null,
      },
      {
        url: '/api/demo/recurring/events/recurring-event-1/one-time',
        method: 'POST',
        body: null,
      },
    ]
  );
});

test('Model A presents required vault setup proof without claiming transaction authentication', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    threeDSecurePolicy: 'required',
  });
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2 && !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(calls.recurringStart, 1);
  assert.equal(
    elements['verification-title'].textContent,
    'Confirmed: the card was saved as planned'
  );
  assert.match(elements['verification-copy'].textContent, /recurring mandate/i);
  assert.match(elements['verification-copy'].textContent, /not this transaction/i);
  assert.doesNotMatch(
    elements['verification-title'].textContent,
    /card \+ 3D Secure verified/i
  );

  await elements['run-next-cycle'].dispatch('click');
  assert.equal(calls.nextCycle, 1);
  assert.equal(
    elements['verification-title'].textContent,
    'Confirmed: the card was saved as planned'
  );
  assert.match(elements['verification-copy'].textContent, /not this transaction/i);
});

test('Model B submits the selected currency plan and exposes status and cancellation actions', async () => {
  const { calls, elements } = createClientHarness('route-mismatch');
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2);
  elements['recurring-model'].value = 'braintree_subscription';
  elements.amount.value = '77.00';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 3 && !elements['run-payment'].disabled);

  assert.equal(elements['plan-field'].hidden, false);
  assert.equal(elements['plan-id'].value, 'gbp-monthly');
  assert.equal(elements['plan-id'].disabled, false);
  assert.equal(elements.amount.value, '10.00');
  assert.equal(elements.amount.readOnly, true);
  assert.match(elements['plan-availability'].textContent, /1 plan available for GBP/);
  assert.equal(elements['merchant-managed-copy'].hidden, true);
  assert.equal(elements['braintree-subscription-copy'].hidden, false);
  assert.match(elements['run-payment-label'].textContent, /start subscription/i);

  await elements['demo-payment-form'].dispatch('submit');

  const startRequest = calls.requests.findLast(
    (request) => request.url === '/api/demo/recurring/start'
  );
  assert.equal(startRequest.body.recurringModel, 'braintree_subscription');
  assert.equal(startRequest.body.planId, 'gbp-monthly');
  assert.equal(startRequest.body.amount, '10.00');
  assert.equal(startRequest.body.nonce, 'three-d-secure-upgraded-reference');
  assert.equal(elements['run-next-cycle'].hidden, true);
  assert.equal(elements['run-vault-one-time'].hidden, false);
  assert.equal(elements['refresh-subscription'].hidden, false);
  assert.equal(elements['cancel-subscription'].hidden, false);
  assert.equal(
    elements['recurring-model-proof'].textContent,
    'Braintree runs the billing schedule'
  );
  assert.equal(
    elements['verification-title'].textContent,
    'Confirmed: Braintree processed this as planned'
  );
  assert.match(
    elements['verification-copy'].textContent,
    /No transaction-level 3D Secure authentication was recorded/i
  );

  await elements['refresh-subscription'].dispatch('click');
  assert.equal(calls.subscriptionStatus, 1);
  assert.match(elements['recurring-action-status'].textContent, /Next billing date/);
  assert.doesNotMatch(elements['verification-title'].textContent, /3D Secure verified/i);

  await elements['cancel-subscription'].dispatch('click');
  assert.equal(calls.subscriptionCancel, 1);
  assert.equal(calls.confirmations.length, 1);
  assert.match(calls.confirmations[0], /Future billing cycles will stop/);
  assert.equal(elements['cancel-subscription'].hidden, true);
  assert.equal(elements['inspector-state'].textContent, 'Subscription cancelled');

  const statusRequest = calls.requests.findLast(
    (request) => request.url ===
      '/api/demo/recurring/subscriptions/subscription-event-1'
  );
  assert.deepEqual(
    { method: statusRequest.method, body: statusRequest.body },
    { method: 'GET', body: null }
  );
  const cancelRequest = calls.requests.findLast(
    (request) => request.url ===
      '/api/demo/recurring/subscriptions/subscription-event-1/cancel'
  );
  assert.deepEqual(
    { method: cancelRequest.method, body: cancelRequest.body },
    { method: 'POST', body: null }
  );
});

test('dismissing subscription cancellation leaves Braintree untouched', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    confirmCancellation: false,
  });
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2);
  elements['recurring-model'].value = 'braintree_subscription';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 3 && !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');

  await elements['cancel-subscription'].dispatch('click');

  assert.equal(calls.confirmations.length, 1);
  assert.equal(calls.subscriptionCancel, 0);
  assert.match(elements['recurring-action-status'].textContent, /not changed/i);
  assert.equal(elements['cancel-subscription'].hidden, false);
});

test('Model B fails closed with the exact no-plan state while Model A remains usable', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    planOptions: [],
  });
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2);
  elements['recurring-model'].value = 'braintree_subscription';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 3);

  assert.equal(elements['plan-id'].value, '');
  assert.equal(elements['plan-id'].options[0].textContent, 'No plan available');
  assert.equal(elements['plan-availability'].textContent, 'No plan available');
  assert.equal(elements['run-payment'].disabled, true);
  await elements['demo-payment-form'].dispatch('submit');
  assert.equal(calls.recurringStart, 0);
  assert.match(elements['checkout-status'].textContent, /No plan for GBP/);

  elements['recurring-model'].value = 'merchant_managed';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 4 && !elements['run-payment'].disabled);
  assert.match(elements['run-payment-label'].textContent, /take first payment/i);
});

test('a terminal live subscription status hides cancellation and exposes its Sandbox record', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    subscriptionStatus: 'Expired',
  });
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2);
  elements['recurring-model'].value = 'braintree_subscription';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 3 && !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(elements['cancel-subscription'].hidden, false);
  await elements['refresh-subscription'].dispatch('click');

  assert.equal(calls.subscriptionStatus, 1);
  assert.equal(elements['cancel-subscription'].hidden, true);
  assert.equal(elements['control-panel-link'].hidden, false);
  assert.equal(
    elements['control-panel-link'].href,
    'https://sandbox.braintreegateway.com/merchants/test/subscriptions/subscription-1'
  );
});

test('required-policy Card subscriptions are blocked before authorization and recover with Model A or PayPal', async () => {
  const harness = createClientHarness('authorized', { threeDSecurePolicy: 'required' });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2);
  assert.equal(harness.elements['recurring-model'].options[1].disabled, true);
  assert.equal(harness.elements['recurring-availability'].hidden, false);
  const tokenCount = harness.calls.token;
  harness.elements['recurring-model'].value = 'braintree_subscription';
  await harness.elements['recurring-model'].dispatch('change');
  await waitFor(() => harness.elements['inspector-state'].textContent === 'Not available on this account');
  assert.notEqual(harness.elements['inspector-state'].textContent, "Checkout didn't load", 'a blocked subscription is not an SDK failure');
  assert.equal(harness.calls.token, tokenCount);
  assert.equal(harness.elements['card-fields'].disabled, true);
  assert.equal(harness.elements['run-payment'].disabled, true);
  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.equal(harness.calls.recurringStart, 0);
  assert.equal(harness.calls.threeDSecureVerifications.length, 0);
  assert.match(harness.elements['checkout-status'].textContent, /You run the billing schedule/);

  harness.elements['recurring-model'].value = 'merchant_managed';
  await harness.elements['recurring-model'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 3 && !harness.elements['run-payment'].disabled);
  await choosePayPal(harness);
  assert.equal(harness.elements['recurring-model'].options[1].disabled, false);
  assert.equal(harness.elements['recurring-availability'].hidden, true);
  harness.elements['recurring-model'].value = 'braintree_subscription';
  await harness.elements['recurring-model'].dispatch('change');
  await waitFor(() => harness.calls.paypalRenders === 2);
  await harness.calls.paypalButtonConfig.createBillingAgreement();
  await harness.calls.paypalButtonConfig.onApprove({ billingToken: 'sandbox-billing-token' });
  assert.equal(harness.calls.recurringStart, 1);
});
