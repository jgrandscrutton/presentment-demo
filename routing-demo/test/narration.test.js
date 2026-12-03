'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildPaymentNarration, hasNonce } = require('../presentation/narration');

const UNKNOWN_STATUS =
  'Braintree returned a status this screen does not describe yet. The record is in Activity.';
const SUCCESS_WORDS = /\b(Approved|Authorised|Confirmed|succeeded|paid)\b/;

function route({ matched = true, label = 'UK Store GBP', accountId = 'account-gbp' } = {}) {
  return matched
    ? {
        matched: true,
        intent: { currency: 'GBP', paymentType: 'one_time' },
        account: { label, merchantAccountId: accountId, currency: 'GBP' },
        reason: 'Matched',
        technicalReason: 'matched by policy',
        trace: [],
      }
    : {
        matched: false,
        intent: { currency: 'JPY', paymentType: 'one_time' },
        account: null,
        reason: 'No merchant account for this currency.',
        technicalReason: 'no JPY one-time route',
        trace: [],
      };
}

function verifiedChecks(passed = true) {
  return {
    verification: { passed, expectedMerchantAccountId: 'account-gbp', actualMerchantAccountId: 'account-gbp' },
    currencyVerification: { passed },
    paymentMethodVerification: { passed },
  };
}

// A response body as the one-time route sends it after Braintree answered.
function answered({
  method = 'card',
  expected = 'approved',
  actual = 'approved',
  status = 'submitted_for_settlement',
  mode = 'submit_for_settlement',
  paymentApproved = actual === 'approved',
  threeDSecureVerification = null,
  checks = verifiedChecks(),
  extra = {},
} = {}) {
  return {
    success: actual === 'approved' && expected === actual,
    paymentApproved,
    request: {
      scenarioId: 'gbp-one-time',
      currency: 'GBP',
      paymentType: 'one_time',
      paymentMethod: method,
      transactionMode: mode,
      expectedOutcome: expected,
    },
    route: route(),
    braintreeResult: {
      success: paymentApproved,
      transaction: {
        id: 'txn-1',
        status,
        merchantAccountId: 'account-gbp',
        processorResponseCode: actual === 'processor_declined' ? '2001' : '1000',
        processorResponseText: 'Declined',
      },
    },
    demoOutcome: { expected, actual, matched: expected === actual },
    transactionStatus: status,
    threeDSecureVerification: threeDSecureVerification || {
      applicable: method === 'card',
      required: false,
      performed: false,
      passed: true,
      status: null,
      liabilityShifted: null,
    },
    ...checks,
    ...extra,
  };
}

function stepKeys(narration) {
  return narration.steps.map((entry) => entry.key);
}

function stepNamed(narration, key) {
  return narration.steps.find((entry) => entry.key === key);
}

function assertBusinessIsPlain(narration) {
  for (const entry of narration.steps) {
    assert.match(entry.business, /^[A-Z]/, `sentence case: ${entry.business}`);
    assert.doesNotMatch(entry.business, /[a-z]+_[a-z_]+/, `no snake_case: ${entry.business}`);
    assert.doesNotMatch(entry.business, /\b\d{4}\b|txn-|account-|merchantAccountId|processorResponse/, `no codes or ids: ${entry.business}`);
    assert.doesNotMatch(entry.business, /[{}<>]/, `no JSON or markup: ${entry.business}`);
  }
}

test('an approved card sale reads back each step from the verified result', () => {
  const narration = buildPaymentNarration({
    body: answered(),
    nonceSent: true,
  });

  assert.deepEqual(stepKeys(narration), ['details', 'one_time_token', 'routing', 'answer', 'next']);
  assert.equal(stepNamed(narration, 'details').kind, 'done');
  assert.equal(stepNamed(narration, 'one_time_token').technical, 'hostedFields.tokenize');
  assert.match(stepNamed(narration, 'one_time_token').business, /Our server never sees the card number/);
  assert.equal(
    stepNamed(narration, 'routing').business,
    'Braintree used the account the rule chose: UK Store GBP.'
  );
  assert.equal(stepNamed(narration, 'routing').kind, 'done');
  assert.equal(stepNamed(narration, 'answer').business, 'Approved.');
  assert.equal(stepNamed(narration, 'answer').kind, 'success');
  assert.match(stepNamed(narration, 'answer').technical, /^transaction\.sale · status submitted_for_settlement$/);
  assert.match(stepNamed(narration, 'next').business, /submitted for settlement/);
  assertBusinessIsPlain(narration);
});

test('an authorise-only approval says it is not yet captured and points to Activity', () => {
  const narration = buildPaymentNarration({
    body: answered({ status: 'authorized', mode: 'authorize_only' }),
    nonceSent: true,
  });

  assert.equal(stepNamed(narration, 'answer').business, 'Authorised, not yet captured.');
  assert.equal(stepNamed(narration, 'answer').kind, 'success');
  assert.match(stepNamed(narration, 'next').business, /Capture it in Activity/);
});

test('a processor decline is red, names the bank, and confirms no money moved', () => {
  const narration = buildPaymentNarration({
    body: answered({ expected: 'processor_declined', actual: 'processor_declined', status: 'processor_declined' }),
    nonceSent: true,
  });

  const answer = stepNamed(narration, 'answer');
  assert.equal(answer.kind, 'error');
  assert.equal(answer.business, 'Declined by the bank, as this test planned.');
  assert.match(answer.technical, /processorResponseCode 2001/);
  assert.equal(stepNamed(narration, 'next').business, 'No money moved. The decline is recorded in Activity.');
  assert.doesNotMatch(JSON.stringify(narration), SUCCESS_WORDS);
});

test('a gateway rejection is red and is attributed to Braintree', () => {
  const narration = buildPaymentNarration({
    body: answered({ expected: 'gateway_rejected', actual: 'gateway_rejected', status: 'gateway_rejected' }),
    nonceSent: true,
  });

  assert.equal(stepNamed(narration, 'answer').business, 'Rejected by Braintree, as this test planned.');
  assert.equal(stepNamed(narration, 'answer').kind, 'error');
  assert.equal(stepNamed(narration, 'next').business, 'No money moved. The rejection is recorded in Activity.');
});

test('a bank check that passed appears as a green step between the token and the routing', () => {
  const narration = buildPaymentNarration({
    body: answered({
      threeDSecureVerification: {
        applicable: true,
        required: true,
        performed: true,
        passed: true,
        status: 'authenticate_successful',
        liabilityShifted: true,
        liabilityShiftPossible: true,
      },
    }),
    nonceSent: true,
  });

  assert.deepEqual(stepKeys(narration), [
    'details', 'one_time_token', 'bank_check', 'routing', 'answer', 'next',
  ]);
  const bank = stepNamed(narration, 'bank_check');
  assert.equal(bank.kind, 'success');
  assert.equal(bank.business, 'Bank check passed. Liability for fraud chargebacks moved to the bank.');
  assert.match(bank.technical, /authenticate_successful/);
});

test('a bank check that ran but did not move liability is shown as failed on a required route', () => {
  const body = {
    success: false,
    error: { code: 'THREE_D_SECURE_AUTHENTICATION_FAILED', message: 'The bank check did not move liability.' },
    request: { paymentMethod: 'card', expectedOutcome: 'approved', transactionMode: 'submit_for_settlement' },
    route: route(),
    threeDSecureVerification: {
      applicable: true,
      required: true,
      performed: true,
      passed: false,
      status: 'authenticate_attempt_successful',
      liabilityShifted: false,
    },
  };
  const narration = buildPaymentNarration({ body, nonceSent: true });

  const bank = stepNamed(narration, 'bank_check');
  assert.equal(bank.kind, 'error');
  assert.match(bank.business, /did not move liability/);
  assert.equal(stepNamed(narration, 'answer'), undefined, 'nothing was sent, so no Braintree answer');
  assert.equal(stepNamed(narration, 'stopped'), undefined, 'the bank check step already explains the stop');
  assert.equal(
    stepNamed(narration, 'next').business,
    'No money moved. Nothing was sent to Braintree. Complete the bank check and try again.'
  );
});

test('a required bank check that never ran stops before Braintree and says so', () => {
  const body = {
    success: false,
    error: { code: 'THREE_D_SECURE_REQUIRED', message: 'This account requires a bank check.' },
    request: { paymentMethod: 'card', expectedOutcome: 'approved' },
    route: route(),
    threeDSecureVerification: { applicable: true, required: true, performed: false, passed: false, status: null },
  };
  const narration = buildPaymentNarration({ body, nonceSent: true });

  assert.equal(stepNamed(narration, 'bank_check').kind, 'error');
  assert.equal(
    stepNamed(narration, 'bank_check').business,
    'This account requires a bank check, and none was completed for this card.'
  );
  assert.equal(stepNamed(narration, 'answer'), undefined);
});

test('an optional bank check that ran without moving liability is a neutral note, not a failure', () => {
  const narration = buildPaymentNarration({
    body: answered({
      threeDSecureVerification: {
        applicable: true,
        required: false,
        performed: true,
        passed: true,
        status: 'authenticate_attempt_successful',
        liabilityShifted: false,
      },
    }),
    nonceSent: true,
  });

  const bank = stepNamed(narration, 'bank_check');
  assert.equal(bank.kind, 'info');
  assert.equal(bank.business, 'Bank check finished. Liability for fraud chargebacks did not move to the bank.');
});

test('PayPal uses PayPal wording for the token, the decline and the bank check is left out', () => {
  const narration = buildPaymentNarration({
    body: answered({
      method: 'paypal',
      expected: 'processor_declined',
      actual: 'processor_declined',
      status: 'processor_declined',
      threeDSecureVerification: {
        applicable: false,
        required: false,
        performed: false,
        passed: true,
        status: null,
        liabilityShifted: null,
      },
    }),
    nonceSent: true,
  });

  assert.equal(stepNamed(narration, 'bank_check'), undefined);
  assert.equal(stepNamed(narration, 'one_time_token').business, 'PayPal approval turned into a one-time token.');
  assert.equal(stepNamed(narration, 'one_time_token').technical, 'paypalCheckout.tokenizePayment');
  assert.equal(stepNamed(narration, 'answer').business, 'Declined by PayPal, as this test planned.');
  assert.doesNotMatch(JSON.stringify(narration), /by the bank/);
});

test('an approved PayPal payment is described without any card wording', () => {
  const narration = buildPaymentNarration({
    body: answered({ method: 'paypal', threeDSecureVerification: { applicable: false, performed: false } }),
    nonceSent: true,
  });

  assert.equal(stepNamed(narration, 'answer').business, 'Approved.');
  assert.doesNotMatch(JSON.stringify(narration), /card|bank check/i);
});

test('no matching route stops before Braintree, with a plain next step and no answer', () => {
  const body = {
    success: false,
    error: { code: 'NO_ROUTE', message: 'No merchant account for this currency.' },
    request: { paymentMethod: 'card', expectedOutcome: 'approved' },
    route: route({ matched: false }),
  };
  const narration = buildPaymentNarration({ body, nonceSent: false });

  assert.deepEqual(stepKeys(narration), ['details', 'routing', 'next']);
  const routing = stepNamed(narration, 'routing');
  assert.equal(routing.kind, 'error');
  assert.equal(
    routing.business,
    'No merchant account is set up for this payment, so nothing was sent to Braintree.'
  );
  assert.equal(routing.technical, 'route: no JPY one-time route');
  assert.equal(
    stepNamed(narration, 'next').business,
    'No money moved. Check Readiness to see which merchant accounts are set up.'
  );
  assert.equal(stepNamed(narration, 'answer'), undefined);
  assertBusinessIsPlain(narration);
});

test('a result that differs from the plan is red, says Different from the plan, and never reads as success', () => {
  const narration = buildPaymentNarration({
    body: answered({
      expected: 'processor_declined',
      actual: 'approved',
      status: 'submitted_for_settlement',
      extra: { error: { code: 'UNEXPECTED_DEMO_OUTCOME', message: 'Braintree approved this payment.' } },
    }),
    nonceSent: true,
  });

  const answer = stepNamed(narration, 'answer');
  assert.equal(answer.kind, 'error');
  assert.match(answer.business, /^Different from the plan\./);
  assert.doesNotMatch(JSON.stringify(narration), /Confirmed|Approved\.|Authorised|succeeded/);
  assert.equal(stepNamed(narration, 'next').business, 'Do not retry. Check the payment in Activity first.');
  assert.equal(narration.steps.some((entry) => entry.kind === 'success'), false);
});

test('a PayPal decline that Braintree approved is a mismatch with no success wording', () => {
  const narration = buildPaymentNarration({
    body: answered({
      method: 'paypal',
      expected: 'processor_declined',
      actual: 'approved',
      threeDSecureVerification: { applicable: false, performed: false },
    }),
    nonceSent: true,
  });

  assert.equal(narration.steps.some((entry) => entry.kind === 'success'), false);
  assert.match(stepNamed(narration, 'answer').business, /^Different from the plan\./);
});

test('a post-sale verification failure is a mismatch, not a success', () => {
  const body = answered({
    checks: {
      verification: { passed: false, expectedMerchantAccountId: 'account-gbp', actualMerchantAccountId: 'account-other' },
      currencyVerification: { passed: true },
      paymentMethodVerification: { passed: true },
    },
    extra: {
      success: false,
      error: { code: 'ROUTE_VERIFICATION_FAILED', message: 'Braintree returned a different account.' },
    },
  });
  const narration = buildPaymentNarration({ body, nonceSent: true });

  assert.equal(stepNamed(narration, 'routing').kind, 'error');
  assert.match(stepNamed(narration, 'routing').technical, /returned account-other/);
  assert.equal(stepNamed(narration, 'answer').kind, 'error');
  assert.match(stepNamed(narration, 'answer').business, /^Different from the plan\./);
  assert.equal(stepNamed(narration, 'next').business, 'Do not retry. Check the payment in Activity first.');
});

test('a status the screen does not describe gets the plain fallback, not a guess', () => {
  const body = {
    success: false,
    error: { code: 'UNEXPECTED_DEMO_OUTCOME', message: 'Braintree returned a different result.' },
    request: { paymentMethod: 'card', expectedOutcome: 'approved', transactionMode: 'submit_for_settlement' },
    route: route(),
    braintreeResult: { success: false, transaction: null },
    demoOutcome: { expected: 'approved', actual: 'failed', matched: false },
    verification: { passed: true },
    currencyVerification: { passed: true },
    threeDSecureVerification: { applicable: true, required: false, performed: false },
  };
  const narration = buildPaymentNarration({ body, nonceSent: true });

  const answer = stepNamed(narration, 'answer');
  assert.equal(answer.kind, 'error', 'a status that differs from the plan is red');
  assert.equal(answer.business, `Different from the plan. ${UNKNOWN_STATUS}`);
  assert.equal(narration.steps.some((entry) => entry.kind === 'success'), false);

  const unknown = buildPaymentNarration({
    body: { ...body, error: undefined, demoOutcome: { expected: 'approved', actual: 'failed', matched: null } },
    nonceSent: true,
  });
  assert.equal(stepNamed(unknown, 'answer').business, UNKNOWN_STATUS);
  assert.equal(stepNamed(unknown, 'answer').kind, 'info');
});

test('a Braintree request that failed without a usable result says Braintree may have taken it', () => {
  const body = {
    success: false,
    error: {
      code: 'BRAINTREE_REQUEST_FAILED',
      message: 'Braintree did not return a usable result. Check the Sandbox Control Panel before retrying.',
    },
    request: { paymentMethod: 'card', expectedOutcome: 'approved' },
    route: route(),
  };
  const narration = buildPaymentNarration({ body, nonceSent: true });

  assert.equal(stepNamed(narration, 'stopped').kind, 'error');
  assert.equal(stepNamed(narration, 'stopped').technical, 'error code BRAINTREE_REQUEST_FAILED');
  assert.equal(
    stepNamed(narration, 'next').business,
    'This screen cannot tell whether Braintree took the payment. Check the Sandbox Control Panel before you retry.'
  );
});

test('a refusal before Braintree uses its own message and never shows the code in Business', () => {
  const body = {
    success: false,
    error: { code: 'PAYMENT_METHOD_REQUIRED', message: 'Choose and authorise a Sandbox payment method before running the payment.' },
    request: { paymentMethod: 'card', expectedOutcome: 'approved' },
    route: route(),
  };
  const narration = buildPaymentNarration({ body, nonceSent: false });

  assert.equal(stepNamed(narration, 'stopped').business, body.error.message);
  assert.equal(stepNamed(narration, 'stopped').technical, 'error code PAYMENT_METHOD_REQUIRED');
  assert.equal(
    stepNamed(narration, 'next').business,
    'No money moved. Nothing was sent to Braintree. Correct the item above, then try again.'
  );
  assertBusinessIsPlain(narration);
});

test('the technical line carries the Braintree API name, and only Technical text carries raw codes', () => {
  const narration = buildPaymentNarration({
    body: answered({ expected: 'processor_declined', actual: 'processor_declined', status: 'processor_declined' }),
    nonceSent: true,
  });

  assert.match(stepNamed(narration, 'answer').technical, /^transaction\.sale/);
  assert.match(stepNamed(narration, 'one_time_token').technical, /^hostedFields\.tokenize$/);
  for (const entry of narration.steps) {
    assert.equal(typeof entry.technical, 'string');
    assert.ok(entry.technical.length > 0, `technical text for ${entry.key}`);
  }
});

test('the first charge of a merchant-run plan is read from its returned result when no comparison is sent', () => {
  const body = {
    success: true,
    request: { paymentMethod: 'card', expectedOutcome: 'approved', transactionMode: 'submit_for_settlement' },
    route: route(),
    recurringModel: 'merchant_managed',
    transactionSource: 'recurring_first',
    braintreeResult: {
      success: true,
      transaction: { status: 'submitted_for_settlement', processorResponseCode: '1000' },
    },
    verification: { passed: true },
    threeDSecureVerification: { applicable: true, required: false, performed: false },
  };
  const narration = buildPaymentNarration({
    body,
    nonceSent: true,
    endpoint: 'recurring/start',
  });

  assert.equal(stepNamed(narration, 'details').technical, 'POST recurring/start');
  assert.equal(stepNamed(narration, 'answer').kind, 'success');
  assert.equal(stepNamed(narration, 'answer').business, 'Approved.');
});

test('steps never exceed six, and every kind is one the console can colour', () => {
  const scenarios = [
    answered(),
    answered({ expected: 'processor_declined', actual: 'processor_declined', status: 'processor_declined' }),
    answered({ actual: 'approved', expected: 'processor_declined' }),
    answered({
      threeDSecureVerification: {
        applicable: true, required: true, performed: true, passed: true, status: 'authenticate_successful', liabilityShifted: true,
      },
    }),
  ];
  for (const body of scenarios) {
    const narration = buildPaymentNarration({ body, nonceSent: true });
    assert.ok(narration.steps.length >= 2 && narration.steps.length <= 6, `count ${narration.steps.length}`);
    for (const entry of narration.steps) {
      assert.ok(['done', 'success', 'error', 'info'].includes(entry.kind), entry.kind);
      assert.deepEqual(Object.keys(entry).sort(), ['business', 'key', 'kind', 'technical']);
    }
  }
});

test('nothing in the narration carries a secret, a nonce or a card number', () => {
  const body = answered({
    extra: {
      paymentMethodNonce: 'fake-valid-nonce-should-not-appear',
      braintreeResult: {
        success: true,
        transaction: { id: 'txn-9', status: 'submitted_for_settlement', processorResponseCode: '1000', processorResponseText: 'Approved' },
      },
    },
  });
  const serialized = JSON.stringify(buildPaymentNarration({ body, nonceSent: true }));

  assert.equal(serialized.includes('fake-valid-nonce'), false);
  assert.equal(serialized.includes('4111'), false);
  assert.equal(serialized.includes('"nonce"'), false);
});

test('hasNonce accepts only a non-empty string', () => {
  assert.equal(hasNonce('fake-nonce'), true);
  assert.equal(hasNonce('   '), false);
  assert.equal(hasNonce(undefined), false);
  assert.equal(hasNonce(42), false);
});

test('a missing body still returns a valid, plain narration with no routing claim', () => {
  const narration = buildPaymentNarration({});

  assert.deepEqual(stepKeys(narration), ['details', 'answer', 'next']);
  assert.equal(stepNamed(narration, 'answer').business, UNKNOWN_STATUS);
  assert.equal(stepNamed(narration, 'next').business, 'Check the payment in Activity before you try again.');
});

test('a passed bank check on a declined payment never says liability moved', () => {
  const narration = buildPaymentNarration({
    body: answered({
      actual: 'processor_declined',
      expected: 'processor_declined',
      status: 'processor_declined',
      threeDSecureVerification: {
        applicable: true,
        required: true,
        performed: true,
        passed: true,
        status: 'authenticate_successful',
        liabilityShifted: true,
        liabilityShiftPossible: true,
      },
    }),
    nonceSent: true,
  });

  const bank = stepNamed(narration, 'bank_check');
  assert.equal(bank.kind, 'success');
  assert.equal(bank.business, 'Bank check passed. The payment was not approved, so no liability moved.');
  assert.doesNotMatch(JSON.stringify(narration), /liability for fraud chargebacks moved to the bank/i);
  assert.doesNotMatch(JSON.stringify(narration), /Liability for fraud chargebacks moved/);
});

test('a shifted bank check with an unknown approval says the shift is not confirmed', () => {
  const body = answered({
    threeDSecureVerification: {
      applicable: true,
      required: true,
      performed: true,
      passed: true,
      status: 'authenticate_successful',
      liabilityShifted: true,
      liabilityShiftPossible: true,
    },
  });
  delete body.paymentApproved;
  delete body.braintreeResult.success;
  const narration = buildPaymentNarration({ body, nonceSent: true });

  const bank = stepNamed(narration, 'bank_check');
  assert.equal(bank.kind, 'info');
  assert.equal(bank.business, 'Bank check passed. The liability shift is not confirmed.');
});
