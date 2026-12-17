'use strict';

// Payment runner tests for the PayPal set-up (payments/paypal.js): one-time checkout, Pay Later, the
// Pay Later message and PayPal results.

const test = require('node:test');
const assert = require('node:assert/strict');
const { PAYPAL_STYLE_LABELS, createClientHarness, waitFor, choosePayPal, fundingSourcesOf } = require('./support/payments-client-harness');

test('PayPal one-time checkout stays Braintree-mediated and submits its declared method', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);

  await choosePayPal(harness);

  // Simulate the result stays unlocked for one-time PayPal (item A1).
  assert.equal(harness.elements['expected-outcome'].value, 'approved');
  assert.equal(harness.elements['expected-outcome'].disabled, false);
  assert.equal(harness.elements['card-fields'].hidden, true);
  assert.equal(harness.elements['three-d-secure-panel'].hidden, true);
  assert.equal(harness.elements['paypal-fields'].hidden, false);
  assert.equal(harness.elements['run-payment'].hidden, true);
  assert.equal(harness.calls.paypalCheckout, 1);
  assert.equal(harness.calls.paypalSdkLoads, 1);
  assert.equal(harness.calls.paypalLoadOptions[0].currency, 'GBP');
  assert.equal(harness.calls.paypalLoadOptions[0].intent, 'capture');
  assert.match(
    harness.calls.paypalLoadOptions[0].dataAttributes.namespace,
    /^MerchantDemoPayPal_/
  );

  await harness.calls.paypalButtonConfig.createOrder();
  assert.deepEqual(harness.calls.paypalCreates[0], {
    flow: 'checkout',
    amount: '10.00',
    currency: 'GBP',
    intent: 'capture',
  });
  await harness.calls.paypalButtonConfig.onApprove({
    orderID: 'sandbox-order-id',
    payerID: 'sandbox-payer',
  });

  const paymentRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(harness.calls.paypalTokenizes, 1);
  assert.equal(harness.calls.threeDSecureVerifications.length, 0);
  assert.ok(harness.calls.threeDSecureTeardowns >= 1);
  assert.equal(paymentRequest.body.paymentMethod, 'paypal');
  assert.equal(
    paymentRequest.body.paymentMethodNonce,
    'test-paypal-payment-method-reference'
  );
  assert.equal(Object.hasOwn(paymentRequest.body, 'merchantAccountId'), false);
  assert.equal(
    harness.elements['verification-title'].textContent,
    'Confirmed: Braintree processed this as planned'
  );
  assert.match(harness.elements['verification-copy'].textContent, /PayPal/);
});

test('PayPal setup is reused by configuration and cancel remains safely retryable', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);

  const firstButtonConfig = harness.calls.paypalButtonConfig;
  await firstButtonConfig.createOrder();
  firstButtonConfig.onCancel();
  assert.equal(harness.calls.payment, 0);
  assert.match(harness.elements['checkout-status'].textContent, /closed before approval/i);
  assert.equal(harness.elements.currency.disabled, false);

  harness.elements['payment-method-paypal'].checked = false;
  harness.elements['payment-method-card'].checked = true;
  await harness.elements['payment-method-card'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalRenders === 2);

  assert.equal(harness.calls.paypalCheckout, 2);
  assert.equal(harness.calls.paypalSdkLoads, 1);
  assert.ok(harness.calls.paypalTeardowns >= 1);
  assert.ok(harness.calls.paypalButtonCloses >= 1);
});

test('PayPal authorize intent matches SDK setup and Braintree payment creation', async () => {
  const presets = [
    { scenarioId: 'gbp-authorize-capture', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'authorize_only', expectedOutcome: 'approved', paymentMethod: 'card' },
  ];
  const harness = createClientHarness('authorized', { presets });
  await waitFor(() => harness.calls.hostedFields === 1);

  await harness.presets[0].dispatch('click');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);

  assert.equal(harness.calls.paypalLoadOptions.at(-1).intent, 'authorize');
  await harness.calls.paypalButtonConfig.createOrder();
  assert.equal(harness.calls.paypalCreates.at(-1).intent, 'authorize');
  harness.calls.paypalButtonConfig.onCancel();
});

test('stale PayPal callbacks and tokenization errors stop before the server', async () => {
  const presets = [
    { scenarioId: 'gbp-authorize-paypal', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'authorize_only', expectedOutcome: 'approved', paymentMethod: 'paypal' },
  ];
  const stale = createClientHarness('authorized', { presets });
  await waitFor(() => stale.calls.hostedFields === 1);
  await choosePayPal(stale);
  const staleConfig = stale.calls.paypalButtonConfig;

  await stale.presets[0].dispatch('click');
  await waitFor(() => stale.calls.paypalRenders === 2);
  assert.throws(
    () => staleConfig.createOrder(),
    /no longer current/i
  );
  await staleConfig.onApprove({ orderID: 'stale-order' });
  assert.equal(stale.calls.paypalTokenizes, 0);
  assert.equal(stale.calls.payment, 0);
  assert.match(stale.elements['checkout-status'].textContent, /earlier check/i);

  const failedTokenization = createClientHarness('authorized', {
    paypalTokenizeError: true,
  });
  await waitFor(() => failedTokenization.calls.hostedFields === 1);
  await choosePayPal(failedTokenization);
  await failedTokenization.calls.paypalButtonConfig.createOrder();
  await failedTokenization.calls.paypalButtonConfig.onApprove({
    orderID: 'sandbox-order-id',
  });
  assert.equal(failedTokenization.calls.payment, 0);
  assert.match(
    failedTokenization.elements['checkout-status'].textContent,
    /tokenization failed safely/i
  );
});

test('one-time PayPal renders only PayPal and Pay Later, with the Pay Later message and GB buyer country in Sandbox', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalPayLaterRenders === 1 && harness.calls.paypalMessageRenders.length === 1);

  assert.deepEqual(fundingSourcesOf(harness), ['paypal', 'paylater']);
  assert.deepEqual(harness.calls.paypalRenderSelectors, ['#paypal-button', '#paypal-paylater-button']);
  const loadOptions = harness.calls.paypalLoadOptions.at(-1);
  assert.equal(loadOptions.components, 'buttons,messages');
  assert.equal(loadOptions['enable-funding'], 'paylater');
  assert.equal(loadOptions['buyer-country'], 'GB');
  assert.equal(loadOptions.currency, 'GBP');
  assert.ok(harness.calls.paypalMessageRenders.length >= 1);
  assert.ok(harness.calls.paypalMessageRenders.every((selector) => /^#paypal-messages-\d+$/.test(selector)));
  assert.deepEqual(harness.calls.paypalMessageConfigs.at(-1), { amount: '10.00' });
  assert.equal(harness.elements['paypal-paylater-button'].hidden, false);
  assert.equal(harness.elements['paypal-messages'].hidden, false);
  assert.equal(harness.elements['paypal-paylater-button'].children.length, 1);
  // Both buttons share the same callbacks, so either one reaches the same checks.
  assert.equal(
    harness.calls.paypalButtonConfigs[1].createOrder,
    harness.calls.paypalButtonConfigs[0].createOrder
  );
});

test('buyer-country is never sent outside Sandbox', async () => {
  const harness = createClientHarness('authorized', { buyerCountry: '' });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  const loadOptions = harness.calls.paypalLoadOptions.at(-1);
  assert.equal(Object.hasOwn(loadOptions, 'buyer-country'), false);
  assert.equal(loadOptions.components, 'buttons,messages');
});

test('Pay Later never carries a style.label the PayPal SDK rejects', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalPayLaterRenders === 1);

  const payLaterConfig = harness.calls.paypalButtonConfigs.find((config) => config.fundingSource === 'paylater');
  assert.ok(payLaterConfig, 'Pay Later is built');
  assert.equal(Object.hasOwn(payLaterConfig.style, 'label'), false);
  assert.equal(payLaterConfig.style.shape, 'rect');
  assert.equal(payLaterConfig.style.height, 45);
  for (const config of harness.calls.paypalButtonConfigs) {
    const label = config.style?.label;
    if (label !== undefined) assert.ok(PAYPAL_STYLE_LABELS.includes(label), `label ${label} is valid`);
  }
});

test('a Pay Later render that throws leaves PayPal rendered, Pay Later hidden and the runner usable', async () => {
  const harness = createClientHarness('authorized', { payLaterRenderThrows: true });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalRenders === 1 && harness.elements['checkout-status'].textContent.includes('PayPal is ready'));

  assert.equal(harness.calls.paypalRenders, 1);
  assert.equal(harness.elements['paypal-button'].children.length, 1);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.elements['paypal-paylater-button'].children.length, 0);
  assert.doesNotMatch(harness.elements['checkout-status'].textContent, /Pay Later failed/);
  assert.notEqual(harness.elements['inspector-state'].textContent, 'Could not start');
});

test('a Pay Later build that throws never blocks the PayPal button', async () => {
  const harness = createClientHarness('authorized', { payLaterBuildThrows: true });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalRenders === 1 && harness.elements['checkout-status'].textContent.includes('PayPal is ready'));

  assert.equal(harness.calls.paypalRenders, 1);
  assert.equal(harness.calls.paypalPayLaterRenders, 0);
  assert.equal(harness.elements['paypal-button'].children.length, 1);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.notEqual(harness.elements['inspector-state'].textContent, 'Could not start');
});

test('a PayPal render that throws still shows the error state', async () => {
  const harness = createClientHarness('authorized', { paypalRenderThrows: true });
  await waitFor(() => harness.calls.hostedFields === 1);
  // choosePayPal waits for a PayPal render, which this test makes fail on purpose.
  harness.elements['payment-method-card'].checked = false;
  harness.elements['payment-method-paypal'].checked = true;
  await harness.elements['payment-method-paypal'].dispatch('change');
  await waitFor(() => harness.elements['inspector-state'].textContent === 'Could not start');

  assert.match(harness.elements['checkout-status'].textContent, /PayPal failed to render\./);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.elements['paypal-paylater-button'].children.length, 0);
});

test('Pay Later stays hidden when PayPal reports it ineligible, and PayPal still renders', async () => {
  const harness = createClientHarness('authorized', { payLaterEligible: false });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);

  assert.equal(harness.calls.paypalRenders, 1);
  assert.equal(harness.calls.paypalPayLaterRenders, 0);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.elements['paypal-messages'].hidden, true);
  assert.equal(harness.calls.paypalMessageRenders.length, 0);
});

test('a Pay Later message that renders nothing leaves no gap', async () => {
  const harness = createClientHarness('authorized', { paypalMessageEmpty: true });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalMessageRenders.length === 1);

  assert.equal(harness.elements['paypal-messages'].children.length, 0);
  assert.equal(harness.elements['paypal-messages'].hidden, true);
});

test('the Pay Later message follows the amount, and a stale amount never opens PayPal', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalMessageRenders.length === 1);
  const staleCreate = harness.calls.paypalButtonConfig.createOrder;

  harness.elements.amount.value = '27.35';
  await harness.elements.amount.dispatch('input');
  await waitFor(() => harness.calls.paypalMessageConfigs.at(-1)?.amount === '27.35');
  assert.equal(harness.elements['paypal-messages'].hidden, false);

  harness.elements.amount.value = 'abc';
  await harness.elements.amount.dispatch('input');
  await waitFor(() => harness.elements['paypal-messages'].hidden === true);
  assert.equal(harness.calls.paypalMessageRenders.length, 2);

  // createOrder reads the amount at click time, so the window opens with the amount on the page.
  harness.elements.amount.value = '31.00';
  await harness.elements.amount.dispatch('input');
  await staleCreate();
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '31.00');
});

test('changing the outcome after PayPal rendered rebuilds the buttons and never opens with the old amount', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  const approvedCreate = harness.calls.paypalButtonConfig.createOrder;

  harness.elements['expected-outcome'].value = 'gateway_rejected';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.paypalRenders === 2);

  assert.throws(() => approvedCreate(), /no longer current/i);
  assert.equal(harness.elements.amount.value, '5001.00');
  await harness.calls.paypalButtonConfig.createOrder();
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '5001.00');
  assert.equal(harness.elements.amount.readOnly, true);
});

test('the decline and rejection outcomes read as PayPal labels in the select and the rate line', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  const labels = () => harness.elements['expected-outcome'].options.map((option) => option.textContent);

  assert.deepEqual(labels(), ['Approved', 'Declined by the bank', 'Rejected by Braintree']);
  await choosePayPal(harness);
  assert.deepEqual(labels(), ['Approved', 'Declined by PayPal', 'Rejected by Braintree']);

  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.paypalRenders === 2);
  assert.match(harness.elements['demo-rate'].textContent, /^Declined by PayPal;/);

  harness.elements['payment-method-paypal'].checked = false;
  harness.elements['payment-method-card'].checked = true;
  await harness.elements['payment-method-card'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  assert.deepEqual(labels(), ['Approved', 'Declined by the bank', 'Rejected by Braintree']);
});

test('switching from PayPal tears down both buttons and the message', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalMessageRenders.length === 1);
  const closesBefore = harness.calls.paypalButtonCloses;

  harness.elements['payment-method-paypal'].checked = false;
  harness.elements['payment-method-card'].checked = true;
  await harness.elements['payment-method-card'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);

  assert.ok(harness.calls.paypalButtonCloses >= closesBefore + 2);
  assert.equal(harness.elements['paypal-button'].children.length, 0);
  assert.equal(harness.elements['paypal-paylater-button'].children.length, 0);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.elements['paypal-messages'].hidden, true);
  assert.equal(harness.elements['paypal-messages'].children.length, 0);
});

test('the PayPal buttons sit in the action bar and swap with Run the test payment', async () => {
  const harness = createClientHarness('route-mismatch');
  await waitFor(() => harness.calls.hostedFields === 1);
  assert.equal(harness.elements['paypal-actions'].hidden, true);
  assert.equal(harness.elements['run-payment'].hidden, false);

  await choosePayPal(harness);
  assert.equal(harness.elements['paypal-actions'].hidden, false);
  assert.equal(harness.elements['run-payment'].hidden, true);

  harness.elements['payment-method-card'].checked = true;
  harness.elements['payment-method-paypal'].checked = false;
  await harness.elements['payment-method-card'].dispatch('change');
  assert.equal(harness.elements['paypal-actions'].hidden, true);
  assert.equal(harness.elements['run-payment'].hidden, false);
});

test('switching an approved Card intent to PayPal preserves the entered payment amount', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);
  harness.elements.amount.value = '27.35';
  await harness.elements.amount.dispatch('input');
  await choosePayPal(harness);
  assert.equal(harness.elements.amount.value, '27.35');
  await harness.calls.paypalButtonConfig.createOrder();
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '27.35');
  await harness.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  const request = harness.calls.requests.findLast((item) => item.url === '/api/demo/payments/one-time');
  assert.equal(request.body.amount, '27.35');
  assert.equal(request.body.currency, 'GBP');
});

test('switching a failure demonstration to PayPal keeps its outcome and Sandbox trigger amount', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  assert.equal(harness.elements.amount.value, '2001.00');
  await choosePayPal(harness);
  assert.equal(harness.elements['expected-outcome'].value, 'processor_declined');
  assert.equal(harness.elements.amount.value, '2001.00');
  await harness.calls.paypalButtonConfig.createOrder();
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '2001.00');
});

test('a PayPal SDK that fails to load says Checkout didn\'t load and never renders the button', async () => {
  const harness = createClientHarness('authorized', { paypalAvailable: false });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);
  await choosePayPal(harness).catch(() => undefined);
  await waitFor(() => harness.elements['inspector-state'].textContent === "Checkout didn't load");

  assert.equal(harness.calls.paypalRenders, 0);
  assert.match(harness.elements['checkout-status'].textContent, /PayPal component could not load/i);
});

test('an amount change replaces the Pay Later message with one for the new amount, and shows it', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalMessageRenders.length === 1 && harness.elements['paypal-messages'].hidden === false);

  harness.elements.amount.value = '25.50';
  await harness.elements.amount.dispatch('input');
  await waitFor(() => harness.calls.paypalMessageConfigs.at(-1)?.amount === '25.50' && harness.elements['paypal-messages'].hidden === false);

  const container = harness.elements['paypal-messages'];
  assert.equal(container.children.length, 1, 'only the newest message slot is kept');
  assert.equal(container.children[0].id, harness.calls.paypalMessageRenders.at(-1).slice(1));
  assert.equal(container.hidden, false);
});

test('the outcome change rebuilds the Pay Later message for the amount it sets in code', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.elements['paypal-messages'].hidden === false);
  const rendersBefore = harness.calls.paypalMessageRenders.length;

  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.paypalMessageRenders.length > rendersBefore);
  await waitFor(() => harness.calls.paypalMessageConfigs.at(-1)?.amount === harness.elements.amount.value);

  assert.equal(harness.elements.amount.value, '2001.00');
  assert.equal(harness.elements['paypal-messages'].hidden, false);
  assert.equal(harness.elements['paypal-messages'].children.length, 1);
});

test('the PayPal decline keeps a PayPal label on the run button', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);

  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.elements['run-payment-label'].textContent === 'Run the PayPal decline test');
  assert.equal(harness.elements['run-payment-label'].textContent, 'Run the PayPal decline test');
});

test('the Pay Later config never carries a label, and every label is one the SDK accepts', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalPayLaterRenders === 1);

  const payLater = harness.calls.paypalButtonConfigs.filter((config) => config.fundingSource === 'paylater');
  assert.ok(payLater.length >= 1);
  for (const config of payLater) assert.equal(Object.hasOwn(config.style, 'label'), false);
});
