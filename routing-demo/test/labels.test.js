'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const LABELS_PATH = path.join(__dirname, '..', 'public', 'scripts', 'console', 'labels.js');
const labels = require(LABELS_PATH);

function loadIntoWindow() {
  const window = {};
  vm.runInNewContext(fs.readFileSync(LABELS_PATH, 'utf8'), { window });
  return window.MerchantLabels;
}

test('labels.js under Node exports the API and sets no global', () => {
  assert.equal(typeof labels.statusLabel, 'function');
  assert.equal(typeof globalThis.MerchantLabels, 'undefined');
});

test('labels.js in a window context sets window.MerchantLabels with the same API', () => {
  const browser = loadIntoWindow();
  assert.deepEqual(Object.keys(browser).sort(), Object.keys(labels).sort());
  assert.equal(browser.statusLabel('authorized'), labels.statusLabel('authorized'));
  assert.equal(
    browser.liabilityState({ paymentApproved: true, liabilityShifted: true }),
    'moved'
  );
  assert.equal(browser.outcomeLabel('processor_declined', 'paypal'), 'Declined by PayPal');
});

test('every exported object is frozen', () => {
  for (const [name, value] of Object.entries(labels)) {
    if (typeof value !== 'object' || value === null) continue;
    assert.equal(Object.isFrozen(value), true, `${name} is frozen`);
  }
});

test('authorized is Awaiting capture everywhere, and the other persisted statuses keep their words', () => {
  assert.equal(labels.statusLabel('authorized'), 'Awaiting capture');
  assert.equal(labels.statusLabel('AUTHORIZED'), 'Awaiting capture');
  assert.equal(labels.statusLabel('processor_declined'), 'Declined by the bank');
  assert.equal(labels.statusLabel('gateway_rejected'), 'Rejected by Braintree');
  assert.equal(labels.statusLabel('authorization_expired'), 'Authorisation expired');
  assert.equal(labels.statusLabel('partially_settled'), 'Partly settled');
  assert.equal(labels.statusLabel('unrecognized'), 'Not recognised');
  assert.equal(labels.statusLabel('canceled'), 'Cancelled');
});

test('unknown statuses fall back to sentence case, and blank input gives null', () => {
  assert.equal(labels.statusLabel('some_new_status'), 'Some new status');
  assert.equal(labels.statusLabel('  dispute-opened  '), 'Dispute opened');
  assert.equal(labels.statusLabel(''), null);
  assert.equal(labels.statusLabel('   '), null);
  assert.equal(labels.statusLabel(null), null);
  assert.equal(labels.statusLabel(undefined), null);
});

test('prototype keys are not mistaken for labels', () => {
  assert.equal(labels.statusLabel('constructor'), 'Constructor');
  assert.equal(labels.threeDSecureStatusLabel('constructor'), labels.UNKNOWN_THREE_D_SECURE_LABEL);
  assert.equal(labels.outcomeLabel('constructor', 'card'), 'A different result');
  assert.equal(labels.outcomeLabel('toString', 'paypal'), 'A different result');
});

test('3D Secure labels: the ten known statuses, the unknown fallback and blank input', () => {
  assert.equal(
    labels.threeDSecureStatusLabel('authenticate_frictionless_failed'),
    'Bank check failed without a challenge'
  );
  assert.equal(labels.threeDSecureStatusLabel('authenticate_successful'), 'Authenticated');
  assert.equal(labels.threeDSecureStatusLabel('lookup_bypassed'), 'Bank check skipped');
  assert.equal(Object.keys(labels.THREE_D_SECURE_STATUS_LABELS).length, 10);
  assert.equal(labels.threeDSecureStatusLabel('made_up_status'), 'Bank check result recorded');
  assert.equal(labels.threeDSecureStatusLabel(''), null);
  assert.equal(labels.threeDSecureStatusLabel(null), null);
});

test('3D Secure tones: passed, failed and neutral', () => {
  for (const status of ['authenticate_successful', 'authenticate_attempt_successful']) {
    assert.equal(labels.threeDSecureStatusTone(status), 'passed', status);
  }
  for (const status of [
    'authenticate_frictionless_failed',
    'authenticate_rejected',
    'authenticate_error',
    'lookup_error',
  ]) {
    assert.equal(labels.threeDSecureStatusTone(status), 'failed', status);
  }
  for (const status of ['lookup_enrolled', 'lookup_bypassed', 'made_up_status', '', null]) {
    assert.equal(labels.threeDSecureStatusTone(status), 'neutral', String(status));
  }
});

test('outcome labels: card and PayPal wording, and the fallback', () => {
  assert.equal(labels.outcomeLabel('approved', 'card'), 'Approved');
  assert.equal(labels.outcomeLabel('processor_declined', 'card'), 'Declined by the bank');
  assert.equal(labels.outcomeLabel('processor_declined', 'paypal'), 'Declined by PayPal');
  assert.equal(labels.outcomeLabel('gateway_rejected', 'paypal'), 'Rejected by Braintree');
  assert.equal(labels.outcomeLabel('approved', 'paypal'), 'Approved');
  assert.equal(labels.outcomeLabel('failed', 'card'), 'A different result');
});

test('payment type, mode, recurring model and method labels', () => {
  assert.equal(labels.PAYMENT_TYPE_LABELS.one_time, 'One-time');
  assert.equal(labels.PAYMENT_TYPE_LABELS.recurring, 'Recurring');
  assert.equal(labels.TRANSACTION_MODE_LABELS.submit_for_settlement, 'Charge now');
  assert.equal(labels.TRANSACTION_MODE_LABELS.authorize_only, 'Authorise now, capture later');
  assert.equal(labels.RECURRING_MODEL_LABELS.merchant_managed, 'You run the billing schedule');
  assert.equal(
    labels.RECURRING_MODEL_LABELS.braintree_subscription,
    'Braintree runs the billing schedule'
  );
  assert.deepEqual(
    Object.keys(labels.PAYMENT_METHOD_LABELS).sort(),
    ['apple_pay', 'card', 'google_pay', 'local_payment', 'paypal', 'venmo']
  );
  assert.equal(labels.PAYMENT_METHOD_LABELS.local_payment, 'Local payment method');
});

test('liabilityState: the full matrix', () => {
  const cases = [
    [{ applicable: false, paymentApproved: true, liabilityShifted: true }, 'not_applicable'],
    [{ applicable: false }, 'not_applicable'],
    [{ paymentApproved: false, liabilityShifted: true }, 'not_approved'],
    [{ paymentApproved: false, liabilityShifted: false }, 'not_approved'],
    [{ paymentApproved: false, liabilityShifted: null }, 'not_approved'],
    [{ paymentApproved: true, liabilityShifted: true }, 'moved'],
    [{ liabilityShifted: true }, 'unconfirmed'],
    [{ paymentApproved: null, liabilityShifted: true }, 'unconfirmed'],
    [{ paymentApproved: true, liabilityShifted: false }, 'stayed'],
    [{ liabilityShifted: false }, 'stayed'],
    [{ paymentApproved: true, liabilityShifted: null }, 'not_returned'],
    [{ paymentApproved: true }, 'not_returned'],
    [{}, 'not_returned'],
    [undefined, 'not_returned'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(labels.liabilityState(input), expected, JSON.stringify(input));
  }
});

test('a declined payment after a passed bank check never reads as moved', () => {
  const state = labels.liabilityState({ paymentApproved: false, liabilityShifted: true });
  assert.notEqual(state, 'moved');
  assert.equal(labels.LIABILITY_LABELS[state], 'Fraud chargeback liability did not move, because the payment was not approved');
  assert.equal(labels.LIABILITY_SHORT_LABELS[state], 'Not applicable');
});

test('liability labels and short labels cover every state', () => {
  const states = ['moved', 'stayed', 'not_approved', 'unconfirmed', 'not_returned', 'not_applicable'];
  for (const state of states) {
    assert.ok(labels.LIABILITY_LABELS[state], `long ${state}`);
    assert.ok(labels.LIABILITY_SHORT_LABELS[state], `short ${state}`);
  }
  assert.equal(labels.LIABILITY_LABELS.moved, 'Fraud chargeback liability moved to the bank');
  assert.equal(
    labels.LIABILITY_LABELS.stayed,
    'Fraud chargeback liability stayed with Merchant & Co.'
  );
  assert.equal(labels.LIABILITY_SHORT_LABELS.moved, 'Yes');
  assert.equal(labels.LIABILITY_SHORT_LABELS.stayed, 'No');
  assert.equal(labels.LIABILITY_SHORT_LABELS.unconfirmed, 'Not confirmed');
  assert.equal(
    labels.LIABILITY_LABELS.unconfirmed,
    'Not confirmed whether fraud chargeback liability moved to the bank'
  );
  assert.doesNotMatch(labels.LIABILITY_LABELS.unconfirmed, /liability shift/i);
  assert.equal(labels.LIABILITY_SHORT_LABELS.not_returned, 'Not returned yet');
});
