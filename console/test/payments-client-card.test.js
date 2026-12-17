'use strict';

// Payment runner tests for the card path (payments/card.js): the method chooser, 3D Secure, Hosted
// Fields, the card copy buttons and the card submit checks.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClientHarness, waitFor, submitCardPayment } = require('./support/payments-client-harness');

test('method chooser exposes only policy-enabled methods for the resolved account', async () => {
  const cardOnly = createClientHarness('authorized', {
    paymentMethods: ['card'],
  });
  await waitFor(() => cardOnly.calls.hostedFields === 1);

  assert.equal(cardOnly.elements['payment-method-paypal-option'].hidden, true);
  assert.equal(cardOnly.elements['payment-method-paypal'].disabled, true);
  assert.equal(cardOnly.calls.paypalCheckout, 0);

  const both = createClientHarness('authorized');
  await waitFor(() => both.calls.hostedFields === 1);
  assert.equal(both.elements['payment-method-paypal-option'].hidden, false);
  assert.equal(both.elements['payment-method-paypal'].disabled, false);
});

test('required 3D Secure shares the Hosted Fields client and submits only the upgraded nonce', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 &&
    harness.calls.threeDSecureCreates.length === 1 &&
    !harness.elements['run-payment'].disabled
  );

  const hostedFieldsOptions = harness.calls.hostedFieldsCreates[0];
  const threeDSecureOptions = harness.calls.threeDSecureCreates[0];
  assert.equal(harness.calls.clientCreates.length, 1);
  assert.equal(hostedFieldsOptions.client, threeDSecureOptions.client);
  assert.equal(
    hostedFieldsOptions.client,
    harness.calls.clientCreates[0].client
  );
  assert.equal(threeDSecureOptions.version, 2);
  assert.equal(harness.elements['three-d-secure-panel'].hidden, false);
  assert.match(
    harness.elements['three-d-secure-policy-badge'].textContent,
    /Required/
  );

  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.deepEqual(harness.calls.threeDSecureVerifications, [
    {
      amount: '10.00',
      nonce: 'test-payment-method-reference',
      bin: '400000',
      collectDeviceData: true,
      hasOnLookupComplete: true,
    },
  ]);
  assert.equal(harness.calls.threeDSecureLookupCompletes, 1);
  assert.equal(harness.calls.payment, 1);
  const paymentRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(
    paymentRequest.body.paymentMethodNonce,
    'three-d-secure-upgraded-reference'
  );
  for (const untrustedField of [
    'threeDSecurePolicy',
    'threeDSecureVerification',
    'liabilityShiftPossible',
    'liabilityShifted',
  ]) {
    assert.equal(Object.hasOwn(paymentRequest.body, untrustedField), false);
  }
  assert.equal(
    harness.elements['verification-title'].textContent,
    'Confirmed: Braintree processed this as planned'
  );
  assert.equal(
    harness.elements['three-d-secure-policy-badge'].textContent,
    'Required on this account'
  );
  assert.equal(
    harness.elements['three-d-secure-status'].textContent,
    'Bank check passed.'
  );
  assert.equal(harness.elements['three-d-secure-status'].dataset.state, 'authenticated');
  assert.equal(
    harness.elements['demo-payment-form'].attributes.has('aria-busy'),
    false
  );
});

test('a resolved failed authentication stops before payment on an optional route', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecureResult: {
      nonce: 'failed-three-d-secure-reference',
      liabilityShiftPossible: true,
      liabilityShifted: false,
    },
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 &&
    harness.calls.threeDSecureCreates.length === 1 &&
    !harness.elements['run-payment'].disabled
  );

  harness.threeDSecureScenarioOptions[0].checked = false;
  harness.threeDSecureScenarioOptions[2].checked = true;
  await harness.threeDSecureScenarioOptions[2].dispatch('change');
  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.equal(harness.calls.threeDSecureVerifications.length, 1);
  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.elements['inspector-state'].textContent, 'Bank check stopped');
  assert.match(harness.elements['checkout-status'].textContent, /bank check failed, as selected/i);
  assert.match(harness.elements['checkout-status'].textContent, /No payment was sent/i);
});

test('selecting the failed scenario cannot submit a card that authenticated successfully', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() =>
    harness.calls.hostedFields === 1 &&
    harness.calls.threeDSecureCreates.length === 1 &&
    !harness.elements['run-payment'].disabled
  );

  harness.threeDSecureScenarioOptions[0].checked = false;
  harness.threeDSecureScenarioOptions[2].checked = true;
  await harness.threeDSecureScenarioOptions[2].dispatch('change');
  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.equal(harness.calls.threeDSecureVerifications.length, 1);
  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.calls.recurringStart, 0);
  assert.equal(harness.elements['run-payment'].disabled, false);
  assert.match(harness.elements['checkout-status'].textContent, /bank check passed/i);
  assert.match(harness.elements['checkout-status'].textContent, /failure test card/i);
  assert.match(harness.elements['checkout-status'].textContent, /No payment was sent/i);
});

test('changing 3D Secure controls clears proof from the prior transaction', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() =>
    harness.calls.hostedFields === 1 &&
    harness.calls.threeDSecureCreates.length === 1 &&
    !harness.elements['run-payment'].disabled
  );

  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.equal(harness.elements['verification-card'].hidden, false);

  harness.elements['verification-card'].hidden = false;
  harness.threeDSecureScenarioOptions[0].checked = false;
  harness.threeDSecureScenarioOptions[1].checked = true;
  await harness.threeDSecureScenarioOptions[1].dispatch('change');
  assert.equal(harness.elements['verification-card'].hidden, true);
});

test('3D Secure authentication failure stops before payment and clears the busy state', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
    threeDSecureVerifyError: true,
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled
  );

  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.equal(harness.calls.threeDSecureVerifications.length, 1);
  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.calls.recurringStart, 0);
  assert.equal(harness.elements['run-payment'].disabled, false);
  assert.equal(
    harness.elements['demo-payment-form'].attributes.has('aria-busy'),
    false
  );
  assert.equal(
    harness.elements['three-d-secure-status'].textContent,
    'The bank check stopped the payment.'
  );
  assert.equal(
    harness.elements['three-d-secure-status'].dataset.state,
    'failed'
  );
  assert.equal(
    harness.elements['inspector-state'].textContent,
    'Bank check stopped'
  );
  assert.match(
    harness.elements['checkout-status'].textContent,
    /No payment was sent/i
  );
});

test('a stale 3D Secure challenge cannot submit its upgraded nonce on a newer route', async () => {
  const deferred = {};
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
    threeDSecureDeferred: deferred,
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled
  );

  const submission = harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => deferred.started === true);
  assert.equal(
    harness.elements['demo-payment-form'].attributes.get('aria-busy'),
    'true'
  );

  harness.elements.currency.value = 'JPY';
  await harness.elements.currency.dispatch('change');
  await waitFor(() =>
    harness.calls.preview >= 2 && harness.calls.threeDSecureTeardowns >= 1
  );
  deferred.resolve({
    nonce: 'stale-three-d-secure-reference',
    liabilityShiftPossible: true,
    liabilityShifted: true,
  });
  await submission;

  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.calls.recurringStart, 0);
  assert.ok(harness.calls.threeDSecureTeardowns >= 1);
  assert.equal(
    harness.elements['demo-payment-form'].attributes.has('aria-busy'),
    false
  );
  assert.match(harness.elements['checkout-status'].textContent, /earlier payment/i);
});

test('a required route fails closed when the 3D Secure SDK is unavailable', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
    threeDSecureAvailable: false,
  });
  await waitFor(() =>
    harness.elements['inspector-state'].textContent === 'Bank check unavailable'
  );

  assert.equal(harness.calls.token, 0);
  assert.equal(harness.calls.hostedFields, 0);
  assert.equal(harness.calls.threeDSecureCreates.length, 0);
  assert.equal(harness.elements['run-payment'].disabled, true);
  assert.equal(harness.elements['three-d-secure-panel'].hidden, false);
  assert.match(
    harness.elements['three-d-secure-status'].textContent,
    /bank check is required, but it could not load/i
  );
  assert.match(
    harness.elements['checkout-status'].textContent,
    /needs a bank check, but the bank-check tool did not load/i
  );
});

test('a required route fails closed when the 3D Secure component cannot initialize', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
    threeDSecureCreateError: true,
  });
  await waitFor(() =>
    harness.elements['inspector-state'].textContent === 'Bank check failed to start'
  );

  assert.equal(harness.calls.token, 1);
  assert.equal(harness.calls.hostedFields, 0);
  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.elements['run-payment'].disabled, true);
  assert.equal(harness.elements['three-d-secure-status'].dataset.state, 'failed');
  assert.match(
    harness.elements['checkout-status'].textContent,
    /needs a bank check, but it could not start/i
  );
});

test('an optional 3D Secure initialization failure falls back to plain card checkout', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecureCreateError: true,
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled
  );

  assert.equal(harness.elements['three-d-secure-status'].dataset.state, 'unavailable');
  assert.match(
    harness.elements['three-d-secure-status'].textContent,
    /optional bank check is unavailable/i
  );

  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.equal(harness.calls.threeDSecureVerifications.length, 0);
  assert.equal(harness.calls.payment, 1);
  const paymentRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(paymentRequest.body.paymentMethodNonce, 'test-payment-method-reference');
  assert.equal(Object.hasOwn(paymentRequest.body, 'threeDSecurePolicy'), false);
  assert.equal(Object.hasOwn(paymentRequest.body, 'liabilityShifted'), false);
});

test('a card SDK that fails to load says Checkout didn\'t load, not a bank-check or account state', async () => {
  const harness = createClientHarness('authorized', { hostedFieldsAvailable: false });
  await waitFor(() => harness.elements['inspector-state'].textContent === "Checkout didn't load");

  assert.equal(harness.calls.hostedFields, 0);
  assert.equal(harness.elements['run-payment'].disabled, true);
  assert.match(harness.elements['checkout-status'].textContent, /secure card fields could not load/i);
});

test('copy buttons copy the test card number and confirm it visibly', async () => {
  const written = [];
  const { elements } = createClientHarness('route-mismatch', {
    navigator: {
      clipboard: {
        async writeText(text) {
          written.push(text);
        },
      },
    },
  });
  elements['standard-card-number'].textContent = '4111 1111 1111 1111';

  await elements['copy-standard-card'].dispatch('click');
  await waitFor(() => elements['copy-status'].textContent.includes('Copied'));

  assert.deepEqual(written, ['4111 1111 1111 1111']);
  assert.equal(elements['copy-standard-card'].textContent, 'Copied');
  assert.match(elements['copy-status'].textContent, /Paste it into Card number/);
});

test('the bank-check copy button copies whichever test card the selected result shows', async () => {
  const written = [];
  const harness = createClientHarness('route-mismatch', {
    navigator: {
      clipboard: {
        async writeText(text) {
          written.push(text);
        },
      },
    },
  });
  harness.threeDSecureScenarioOptions[0].checked = false;
  const challenge = harness.threeDSecureScenarioOptions[1];
  challenge.checked = true;
  await challenge.dispatch('change');
  assert.equal(harness.elements['three-d-secure-card-number'].textContent, '4000 0000 0000 2503');

  await harness.elements['copy-three-d-secure-card'].dispatch('click');
  await waitFor(() => written.length === 1);
  assert.deepEqual(written, ['4000 0000 0000 2503']);
});

test('copy falls back to a selection and a manual instruction when the clipboard is unavailable', async () => {
  const { elements } = createClientHarness('route-mismatch');
  elements['dispute-card-number'].textContent = '4023 8984 9398 8028';

  await elements['copy-dispute-card'].dispatch('click');
  await waitFor(() => elements['copy-status'].textContent.includes('not available'));

  assert.match(elements['copy-status'].textContent, /4023 8984 9398 8028/);
  assert.match(elements['copy-status'].textContent, /Ctrl\+C or Cmd\+C/);
  assert.equal(elements['copy-dispute-card'].textContent, '');
});

test('device data from the Data Collector on the payment client travels with the one-time request only', async () => {
  const harness = createClientHarness('authorized', { deviceData: 'device-data-fixture-1' });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  assert.equal(harness.calls.dataCollectorCreates.length, 1);
  assert.equal(
    harness.calls.dataCollectorCreates[0].client,
    harness.calls.hostedFieldsCreates[0].client,
    'the Data Collector must come from the same client as the payment'
  );

  const paymentRequest = await submitCardPayment(harness);
  assert.equal(paymentRequest.body.deviceData, 'device-data-fixture-1');
  assert.doesNotMatch(harness.elements['result-json'].textContent, /device-data-fixture/);
  assert.doesNotMatch(harness.elements['request-json'].textContent, /device-data-fixture/);
});

test('without a Data Collector the payment still runs and sends no deviceData field', async () => {
  const harness = createClientHarness('authorized', { dataCollectorAbsent: true });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  const paymentRequest = await submitCardPayment(harness);
  assert.equal(Object.hasOwn(paymentRequest.body, 'deviceData'), false);
  assert.equal(harness.calls.payment, 1);
});

test('Authentication Insight is requested for the routed account and its psd2 result is shown as Braintree\'s, without claiming it decides the bank check', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'optional',
    regulationEnvironment: 'psd2',
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.deepEqual(harness.calls.tokenizeOptions[0], {
    authenticationInsight: { merchantAccountId: 'paypal2' },
  });
  assert.equal(harness.elements['regulation-environment-copy'].hidden, false);
  assert.equal(
    harness.elements['regulation-environment-copy'].textContent,
    'Authentication Insight: Braintree expects strong customer authentication rules to apply to this card payment.'
  );
  // The account's setting decides the bank check; the insight must not say otherwise.
  assert.doesNotMatch(harness.elements['regulation-environment-copy'].textContent, /needed|required|so the bank check|PSD2/);
});

test('an issuer result Braintree does not report is said plainly, not claimed', async () => {
  const harness = createClientHarness('authorized', { threeDSecurePolicy: 'optional' });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.equal(harness.elements['regulation-environment-copy'].hidden, false);
  assert.equal(
    harness.elements['regulation-environment-copy'].textContent,
    'Authentication Insight: Braintree did not report whether strong customer authentication rules apply to this card payment.'
  );
});

test('an unregulated result is shown as Braintree\'s and never says a bank check is needed', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'optional',
    regulationEnvironment: 'unregulated',
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.equal(harness.elements['regulation-environment-copy'].hidden, false);
  assert.equal(
    harness.elements['regulation-environment-copy'].textContent,
    'Authentication Insight: Braintree does not expect strong customer authentication rules to apply to this card payment.'
  );
  assert.doesNotMatch(harness.elements['regulation-environment-copy'].textContent, /bank check is needed/);
});

test('the page never requests a low-value exemption, even within the limit', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'optional',
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await submitCardPayment(harness);
  assert.equal(harness.calls.threeDSecureVerifications.length, 1);
  assert.equal(Object.hasOwn(harness.calls.threeDSecureVerifications[0], 'requestedExemptionType'), false);
});

test('a blank card submit says what to enter and focuses the card number (HOSTED_FIELDS_FIELDS_EMPTY)', async () => {
  const harness = createClientHarness('authorized', {
    hostedFieldsTokenizeError: {
      code: 'HOSTED_FIELDS_FIELDS_EMPTY',
      message: 'All tokenizable fields are empty.',
    },
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => harness.calls.hostedFieldsFocus.length === 1);

  assert.equal(
    harness.elements['checkout-status'].textContent,
    'Enter the card number, expiry date and security code.'
  );
  assert.deepEqual(harness.calls.hostedFieldsFocus, ['number']);
  assert.equal(harness.calls.payment, 0);
  assert.doesNotMatch(harness.elements['checkout-status'].textContent, /could not be completed/);
});

test('an invalid card field names the field and focuses it (HOSTED_FIELDS_FIELDS_INVALID)', async () => {
  const harness = createClientHarness('authorized', {
    hostedFieldsTokenizeError: {
      code: 'HOSTED_FIELDS_FIELDS_INVALID',
      message: 'Some payment input fields are invalid.',
      details: { invalidFieldKeys: ['cvv'] },
    },
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => harness.calls.hostedFieldsFocus.length === 1);

  assert.equal(harness.elements['checkout-status'].textContent, 'Check the security code and try again.');
  assert.deepEqual(harness.calls.hostedFieldsFocus, ['cvv']);
  assert.equal(harness.calls.payment, 0);
});

test('an unsupported currency never says the bank check is ready (R18)', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', { unmatchedRoute: true });
  await waitFor(() => calls.preview >= 1 && !elements['no-route-notice'].hidden);

  assert.equal(elements['three-d-secure-status'].textContent, 'No bank check, because no account takes this payment.');
  assert.doesNotMatch(elements['three-d-secure-status'].textContent, /Ready/);
  assert.equal(elements['run-payment'].disabled, true, 'nothing can be sent');
});

test('a bank check that did not move liability is never shown as passed (item 1)', async () => {
  const { calls, elements } = createClientHarness('matched-proof', {
    bankCheckWithoutLiability: true,
    threeDSecureResult: {
      nonce: 'three-d-secure-upgraded-reference',
      liabilityShiftPossible: false,
      liabilityShifted: false,
    },
  });
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => calls.payment === 1 && !elements['expected-returned'].hidden);

  assert.equal(
    elements['three-d-secure-status'].textContent,
    'Bank check failed without a challenge. Liability for fraud chargebacks did not move to the bank.'
  );
  assert.equal(elements['three-d-secure-status'].dataset.state, 'failed');
  assert.doesNotMatch(elements['three-d-secure-status'].textContent, /passed/i);
  // The Braintree status word becomes plain copy; the raw code never reaches the page.
  assert.doesNotMatch(elements['three-d-secure-status'].textContent, /authenticate_/);
});

test('a bank check that moved liability still reads as passed (item 1)', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => calls.payment === 1 && !elements['expected-returned'].hidden);

  assert.equal(elements['three-d-secure-status'].textContent, 'Bank check passed.');
  assert.equal(elements['three-d-secure-status'].dataset.state, 'authenticated');
});

test('the card decline keeps the bank label on the run button', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.elements['run-payment-label'].textContent === 'Run the bank decline test');
});
