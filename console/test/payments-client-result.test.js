'use strict';

// Payment runner tests for what a result shows (payments/payment-result.js, result-proof.js,
// expected-returned.js and narration.js): the verification card, the expected-and-returned table and the next steps.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClientHarness, waitFor, choosePayPal, paypalPaymentResponse, oneTimeReply, runCardAgainst } = require('./support/payments-client-harness');

test('a result brings the proof panel back to the top of the viewport only when its top has scrolled above it', async () => {
  for (const [top, expectScroll] of [[-300, true], [40, false]]) {
    const harness = createClientHarness('authorized');
    const panel = harness.elements['inspector-panel'];
    const scrolls = [];
    panel.getBoundingClientRect = () => ({ top });
    panel.scrollIntoView = (options) => scrolls.push(options);
    await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

    await harness.elements['demo-payment-form'].dispatch('submit');
    await waitFor(() => harness.calls.payment === 1 && !harness.elements['next-step'].hidden);

    if (expectScroll) {
      assert.equal(scrolls.length, 1, `top ${top}`);
      assert.equal(scrolls[0].block, 'start');
      assert.equal(scrolls[0].behavior, 'smooth');
    } else {
      assert.equal(scrolls.length, 0, `top ${top}`);
    }
  }
});

test('a PayPal decline that matched reads as declined by PayPal, with no liability and no retry', async () => {
  const harness = createClientHarness('authorized', {
    paymentResponse: (body) => paypalPaymentResponse(body, {
      paymentApproved: false,
      expected: 'processor_declined',
      actual: 'processor_declined',
    }),
  });
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);
  await harness.calls.paypalButtonConfig.createOrder();
  await harness.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  await waitFor(() => harness.elements['next-step'].hidden === false);

  assert.equal(harness.elements['verification-title'].textContent, 'Matched the plan: Braintree declined this as planned.');
  assert.match(harness.elements['checkout-status'].textContent, /^Declined by PayPal as planned\. No payment was approved/);
  assert.equal(harness.elements['checkout-status'].textContent.includes('by the bank'), false);
  assert.equal(harness.elements['next-step-copy'].textContent, 'Nothing was approved, so there is nothing to capture or refund.');
  assert.equal(harness.elements['next-step-link'].textContent, 'Run the approved purchase');
  assert.equal(harness.elements['next-step-secondary-link'].hidden, false);
  assert.equal(harness.elements['next-step-secondary-link'].textContent, 'Open this payment in Activity');
  assert.equal(harness.elements['inspector-state'].textContent, 'As planned');
});

test('a PayPal rejection that matched reads as rejected by Braintree', async () => {
  const harness = createClientHarness('authorized', {
    paymentResponse: (body) => paypalPaymentResponse(body, {
      paymentApproved: false,
      expected: 'gateway_rejected',
      actual: 'gateway_rejected',
    }),
  });
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'gateway_rejected';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);
  await harness.calls.paypalButtonConfig.createOrder();
  await harness.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  await waitFor(() => harness.elements['next-step'].hidden === false);

  assert.equal(harness.elements['verification-title'].textContent, 'Matched the plan: Braintree rejected this as planned.');
  assert.match(harness.elements['checkout-status'].textContent, /^Rejected by Braintree as planned\./);
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '5001.00');
  assert.equal(harness.elements['next-step-link'].textContent, 'Run the approved purchase');
});

test('a PayPal decline that Braintree approves is Different from the plan, never Confirmed', async () => {
  const harness = createClientHarness('authorized', {
    paymentResponse: (body) => paypalPaymentResponse(body, {
      status: 422,
      paymentApproved: true,
      expected: 'processor_declined',
      actual: 'approved',
      success: false,
      error: {
        code: 'UNEXPECTED_DEMO_OUTCOME',
        message: 'Braintree approved this payment, but the plan was Declined by PayPal. Do not retry this transaction.',
      },
    }),
  });
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);
  await harness.calls.paypalButtonConfig.createOrder();
  await harness.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  await waitFor(() => harness.elements['verification-title'].textContent !== '');

  assert.equal(harness.elements['verification-title'].textContent, 'Different from the plan');
  assert.match(harness.elements['verification-copy'].textContent, /Do not retry/);
  assert.equal(harness.elements['checkout-status'].textContent, 'Braintree approved this payment, but the plan was Declined by PayPal. Do not retry this transaction.');
  assert.equal(harness.elements['inspector-state'].textContent, 'Different from the plan');
});

test('a returned payment that matches the plan shows every check in an expected-vs-returned table', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => calls.payment === 1 && !elements['expected-returned'].hidden);

  const rows = elements['expected-returned-rows'].children;
  assert.deepEqual(
    rows.map((row) => row.dataset.state),
    ['match', 'match', 'match', 'neutral'],
    'an optional bank check is shown as not required, not as a mismatch'
  );
  assert.deepEqual(
    rows.map((row) => row.children[0].textContent),
    ['Merchant account', 'Currency', 'Payment method', 'Bank check (3D Secure)'],
    'the payment method check has its own row, shown beside the other checks'
  );
  assert.equal(elements['expected-returned-summary'].textContent, 'All checks match the plan.');
  assert.equal(elements['expected-returned-summary'].attributes.has('role'), false);
  assert.equal(elements['verification-title'].textContent, 'Confirmed: Braintree processed this as planned');
});

test('a returned account that differs from the plan is flagged loudly in the table and the summary', async () => {
  const { calls, elements } = createClientHarness('route-mismatch');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['expected-returned'].hidden);

  const [merchantRow] = elements['expected-returned-rows'].children;
  assert.equal(merchantRow.dataset.state, 'mismatch');
  assert.equal(merchantRow.children[0].textContent, 'Merchant account');
  assert.equal(merchantRow.children[1].children[0].textContent, 'UK Store – GBP');
  assert.equal(merchantRow.children[2].children[0].textContent, 'An account not in your list');
  const [mismatchBadge] = merchantRow.children[3].children;
  assert.match(mismatchBadge.className, /\bstatus--failed\b/);
  assert.equal(mismatchBadge.children[0].textContent, '✕', 'the mismatch glyph is visible text, not hidden');
  assert.equal(mismatchBadge.children[1], 'Mismatch', 'the mismatch label is visible text');
  assert.equal(elements['expected-returned-summary'].attributes.get('role'), 'alert');
  assert.match(elements['expected-returned-summary'].textContent, /^Mismatch: Braintree returned a different merchant account than planned/);
  assert.equal(elements['verification-title'].textContent, "Mismatch: Braintree's answer differs from the plan");
  assert.equal(elements['verification-card'].classList.values.has('is-failed'), true);
});

test('an authorised payment points to its Activity row for capture, and a settled payment points to refund', async () => {
  const authorised = createClientHarness('authorized');
  await waitFor(() => authorised.calls.hostedFields === 1 && !authorised.elements['run-payment'].disabled);
  await authorised.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !authorised.elements['next-step'].hidden);

  assert.equal(
    authorised.elements['next-step-copy'].textContent,
    'This payment is authorised but not yet captured. The money is held until you capture it.'
  );
  assert.equal(authorised.elements['next-step-link'].textContent, 'Capture this payment in Activity');
  assert.equal(authorised.elements['next-step-link'].href, '/demo/log#event-event-authorized-1');

  const settled = createClientHarness('settled-proof');
  await waitFor(() => settled.calls.hostedFields === 1 && !settled.elements['run-payment'].disabled);
  await settled.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !settled.elements['next-step'].hidden);

  assert.equal(settled.elements['next-step-link'].textContent, 'Refund this payment in Activity');
  assert.equal(settled.elements['next-step-link'].href, '/demo/log#event-event-proof-1');
});

test('a submitted payment that is not yet settled offers no capture or refund step', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['expected-returned'].hidden);

  assert.equal(elements['next-step'].hidden, false, 'a waiting-to-settle payment still gets guidance');
  assert.equal(elements['next-step-link'].textContent, 'Open this payment in Activity');
});

test('an approved payment for a failure test is never shown as a confirmed plan (R1)', async () => {
  const { calls, elements } = createClientHarness('unexpected-approved');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['verification-card'].hidden);

  assert.equal(elements['verification-title'].textContent, 'Different from the plan');
  assert.doesNotMatch(elements['verification-title'].textContent, /Confirmed/);
  assert.match(elements['verification-copy'].textContent, /Do not retry/);
  assert.equal(elements['verification-card'].classList.values.has('is-failed'), true);
  assert.match(
    elements['expected-returned-summary'].textContent,
    /^Mismatch: Braintree returned a different result than planned\. Do not retry\./
  );
  assert.equal(elements['expected-returned-summary'].attributes.get('role'), 'alert');
  assert.equal(elements['next-step-link'].textContent, 'Open this payment in Activity');
  assert.equal(elements['next-step-link'].href, '/demo/log#event-event-unexpected-1');
});

test('the bank check line reads its final text once the server has answered (R2)', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => calls.payment === 1 && !elements['expected-returned'].hidden);

  assert.equal(elements['three-d-secure-status'].textContent, 'Bank check passed.');
  assert.doesNotMatch(elements['three-d-secure-status'].textContent, /checking/i);
});

test('an authorised one-time payment does not use subscription wording (R8)', async () => {
  const { calls, elements } = createClientHarness('authorized');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.doesNotMatch(elements['checkout-status'].textContent, /matched the plan/i);
  assert.match(elements['checkout-status'].textContent, /Braintree confirmed the account and currency/);
});

test('a declined payment shows no liability move and labels the optional bank check as not counted (R10)', async () => {
  const { calls, elements } = createClientHarness('expected-decline');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['expected-returned'].hidden);

  const bankRow = elements['expected-returned-rows'].children.find(
    (row) => row.children[0].textContent === 'Bank check (3D Secure)'
  );
  assert.equal(bankRow.children[0].textContent, 'Bank check (3D Secure)');
  assert.equal(bankRow.children[3].children[0].children[1], 'Not counted');
  assert.doesNotMatch(bankRow.children[3].children[0].children[1], /Not required/);
});

test('a declined payment offers the approved purchase, with its Activity row as the secondary link (decline destination)', async () => {
  const { calls, elements } = createClientHarness('expected-decline');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.equal(elements['next-step-link'].textContent, 'Run the approved purchase');
  assert.equal(elements['next-step-link'].href, '/demo/payments?preset=gbp-one-time');
  assert.equal(elements['next-step-secondary-link'].hidden, false);
  assert.equal(elements['next-step-secondary-link'].textContent, 'Open this payment in Activity');
  assert.equal(elements['next-step-secondary-link'].href, '/demo/log#event-event-decline-1');
});

test('a Braintree rejection offers the approved purchase, with its Activity row as the secondary link (rejection destination)', async () => {
  const { calls, elements } = createClientHarness('expected-rejection');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.equal(elements['next-step-link'].textContent, 'Run the approved purchase');
  assert.equal(elements['next-step-secondary-link'].href, '/demo/log#event-event-rejection-1');
});

test('a stopped bank check retries on the page, with its Activity row as the secondary link (bank check destination)', async () => {
  const { calls, elements } = createClientHarness('bank-check-stopped');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.equal(elements['next-step-link'].textContent, 'Try the bank check again');
  assert.equal(elements['next-step-link'].href, '#three-d-secure-scenarios');
  assert.equal(elements['next-step-secondary-link'].textContent, 'Open this payment in Activity');
  assert.equal(elements['next-step-secondary-link'].href, '/demo/log#event-event-blocked-1');
});

test('a chargeback dispute sale points to Disputes, not to the generic Activity link (dispute destination)', async () => {
  const presets = [
    {
      scenarioId: 'gbp-dispute',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '10.00',
      transactionMode: 'submit_for_settlement',
      expectedOutcome: 'approved',
      paymentMethod: 'card',
      disputeScenario: 'true',
    },
  ];
  const { calls, elements, presets: [dispute] } = createClientHarness('matched-proof', { presets });
  await waitFor(() => calls.hostedFields === 1);

  await dispute.dispatch('click');
  await waitFor(() => !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.equal(elements['next-step-link'].textContent, 'Open disputes');
  assert.equal(elements['next-step-link'].href, '/demo/disputes');
  assert.equal(elements['next-step-secondary-link'].hidden, true, 'the generic Activity link is replaced');
});

test('a PayPal payment closed before approval offers the approved purchase', async () => {
  const presets = [
    { scenarioId: 'gbp-paypal', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', paymentMethod: 'paypal' },
  ];
  const harness = createClientHarness('route-mismatch', { presets, paymentMethods: ['card', 'paypal'] });
  await waitFor(() => harness.calls.hostedFields === 1);
  await harness.presets[0].dispatch('click');
  await waitFor(() => harness.calls.paypalButtonConfig);

  harness.calls.paypalButtonConfig.onCancel();

  assert.equal(harness.elements['next-step'].hidden, false);
  assert.equal(harness.elements['next-step-link'].textContent, 'Run the approved purchase');
  assert.equal(harness.elements['next-step-link'].href, '/demo/payments?preset=gbp-one-time');
  assert.match(harness.elements['checkout-status'].textContent, /No payment was sent/);
});

test('an approved payment on a failure test uses plain copy, not the server wording (item 3)', async () => {
  const { calls, elements } = createClientHarness('unexpected-approved');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['verification-card'].hidden);

  assert.equal(
    elements['checkout-status'].textContent,
    'Braintree approved this payment, but the plan was Declined by the bank. Do not retry this transaction.'
  );
  assert.doesNotMatch(elements['checkout-status'].textContent, /sandbox failure|this test expected/);
});

test('the proof headline follows the comparison: matched decline, matched rejection, planned decline that Braintree approved, and a PayPal mismatch (R1)', async () => {
  const matchedDecline = await runCardAgainst((body) => oneTimeReply(body, {
    expected: 'processor_declined',
    actual: 'processor_declined',
  }));
  assert.equal(matchedDecline.elements['verification-title'].textContent, 'Matched the plan: Braintree declined this as planned.');

  const matchedRejection = await runCardAgainst((body) => oneTimeReply(body, {
    expected: 'gateway_rejected',
    actual: 'gateway_rejected',
  }));
  assert.equal(matchedRejection.elements['verification-title'].textContent, 'Matched the plan: Braintree rejected this as planned.');

  const approvedAgainstPlan = await runCardAgainst((body) => oneTimeReply(body, {
    status: 422,
    success: false,
    paymentApproved: true,
    expected: 'processor_declined',
    actual: 'approved',
    error: {
      code: 'UNEXPECTED_DEMO_OUTCOME',
      message: 'Braintree approved this payment, but the plan was Declined by the bank. Do not retry this transaction.',
    },
  }));
  assert.equal(approvedAgainstPlan.elements['verification-title'].textContent, 'Different from the plan');
  assert.equal(approvedAgainstPlan.elements['verification-card'].classList.values.has('status--passed'), false);

  const paypalMismatch = await createClientHarness('authorized', {
    paymentResponse: (body) => oneTimeReply(body, {
      status: 422,
      success: false,
      expected: 'approved',
      actual: 'approved',
      paymentApproved: true,
      actualPaymentMethod: 'card',
      paymentMethodPassed: false,
      error: {
        code: 'PAYMENT_METHOD_VERIFICATION_FAILED',
        message: "Braintree returned a card payment, but this test planned a PayPal payment. Do not retry.",
      },
    }),
  });
  await waitFor(() => paypalMismatch.calls.hostedFields === 1);
  await choosePayPal(paypalMismatch);
  await paypalMismatch.calls.paypalButtonConfig.createOrder();
  await paypalMismatch.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  await waitFor(() => paypalMismatch.elements['verification-card'].hidden === false);

  const mismatchTitle = paypalMismatch.elements['verification-title'].textContent;
  assert.equal(mismatchTitle, "Mismatch: Braintree's answer differs from the plan");
  assert.doesNotMatch(mismatchTitle, /Confirmed/);
});

test('a matched decline is neutral: no green tick, no Confirmed, and it says Braintree declined it as planned', async () => {
  const matchedDecline = await runCardAgainst((body) => oneTimeReply(body, {
    expected: 'processor_declined',
    actual: 'processor_declined',
  }));
  const card = matchedDecline.elements['verification-card'];
  const title = matchedDecline.elements['verification-title'].textContent;
  assert.equal(title, 'Matched the plan: Braintree declined this as planned.');
  assert.doesNotMatch(title, /Confirmed|Approved/);
  assert.equal(matchedDecline.elements['verification-icon'].textContent, '•');
  assert.equal(card.classList.values.has('status--passed'), false);
  assert.equal(card.classList.values.has('status--failed'), false);
  assert.equal(card.classList.values.has('is-failed'), false);
  assert.equal(card.classList.values.has('is-neutral'), true);
  assert.doesNotMatch(matchedDecline.elements['verification-copy'].textContent, /\bapproved\b/i);
});

test('a matched approval keeps the green Confirmed headline and tick', async () => {
  const approved = await runCardAgainst((body) => oneTimeReply(body, {
    paymentApproved: true,
    expected: 'approved',
    actual: 'approved',
  }));
  const card = approved.elements['verification-card'];
  assert.equal(approved.elements['verification-title'].textContent, 'Confirmed: Braintree processed this as planned');
  assert.equal(approved.elements['verification-icon'].textContent, '✓');
  assert.equal(card.classList.values.has('status--passed'), true);
  assert.equal(card.classList.values.has('is-neutral'), false);
});

test('How this payment ran is hidden until a run, then shows the server steps in order in plain words', async () => {
  const narration = {
    steps: [
      { key: 'fields', kind: 'done', business: 'Payment details loaded' },
      { key: 'token', kind: 'done', business: 'Card details turned into a one-time token' },
      { key: 'answer', kind: 'error', business: 'Declined by the bank' },
    ],
  };
  const harness = createClientHarness('authorized', {
    paymentResponse: (body) => oneTimeReply(body, { narration }),
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  assert.equal(harness.elements['payment-narration'].hidden, true, 'hidden before a run');
  assert.equal(harness.elements['narration-steps'].children.length, 0);

  await harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => harness.elements['payment-narration'].hidden === false);

  const items = harness.elements['narration-steps'].children;
  assert.deepEqual(items.map((item) => item.className), [
    'narration-step is-done',
    'narration-step is-done',
    'narration-step is-error',
  ]);
  assert.deepEqual(items.map((item) => item.children[0].textContent), ['1', '2', '3']);
  const copy = items.map((item) => item.children[1]);
  assert.equal(copy[0].children[0].textContent, 'Payment details loaded');
  assert.equal(copy[2].children[0].textContent, 'Declined by the bank');
  assert.equal(copy[0].children.length, 1, 'each step shows its plain sentence only');
});

test('a run with no narration keeps How this payment ran hidden, and an unknown step kind falls back to info', async () => {
  const withoutNarration = await runCardAgainst((body) => oneTimeReply(body));
  assert.equal(withoutNarration.elements['payment-narration'].hidden, true);
  assert.equal(withoutNarration.elements['narration-steps'].children.length, 0);

  const odd = await runCardAgainst((body) => oneTimeReply(body, {
    narration: {
      steps: [
        { key: 'x', kind: 'mystery', business: 'Something happened' },
        { key: 'y', kind: 'success', business: '' },
        { key: 'z', kind: 'success', business: 'Order confirmed' },
      ],
    },
  }));
  assert.equal(odd.elements['payment-narration'].hidden, false);
  const items = odd.elements['narration-steps'].children;
  assert.deepEqual(items.map((item) => item.className), ['narration-step is-info', 'narration-step is-success']);
  assert.equal(items[1].children[1].children[0].textContent, 'Order confirmed');
});
