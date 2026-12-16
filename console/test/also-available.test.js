'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { ALSO_AVAILABLE } = require('../presentation/story');

test('every also-available entry explains why it is not shown', () => {
  assert.equal(ALSO_AVAILABLE.length, 6);
  for (const entry of ALSO_AVAILABLE) {
    assert.ok(entry.name && entry.availability, entry.id);
    assert.ok(entry.reason.length > 40, `${entry.id} has a real reason`);
  }
});

test('the also-available list is UK-trimmed: US-only methods are in the docs, not on the hub', () => {
  const names = ALSO_AVAILABLE.map((entry) => entry.id);
  assert.deepEqual(names, [
    'klarna-pay-now',
    'local-payment-methods',
    'blik',
    'sepa-direct-debit',
    'fastlane',
    'level-2-3-data',
  ]);
  for (const entry of ALSO_AVAILABLE) {
    assert.doesNotMatch(entry.name + entry.availability, /Venmo|ACH|Account Updater|Trustly|Drop-in/i, entry.id);
  }
  const klarna = ALSO_AVAILABLE.find((entry) => entry.id === 'klarna-pay-now');
  assert.equal(klarna.availability, 'Unverified for this account');
  assert.match(klarna.reason, /Control Panel/);
  const local = ALSO_AVAILABLE.find((entry) => entry.id === 'local-payment-methods');
  assert.equal(local.availability, 'Euro account needed');
  assert.doesNotMatch(local.name, /BLIK/, 'BLIK is a zloty method, not a euro one');
  assert.match(local.reason, /Pay by bank/);
  assert.match(local.reason, /This console does not run them/);
  assert.doesNotMatch(local.reason, /Sandbox completion|completed in the Sandbox/i);
  const blik = ALSO_AVAILABLE.find((entry) => entry.id === 'blik');
  assert.equal(blik.availability, 'Polish zloty account needed');
  assert.match(blik.reason, /Polish zloty, not euros/);
  assert.doesNotMatch(blik.reason, /Sandbox completion|completed in the Sandbox/i);
});


test('the Level 2 and 3 reason says the data is optional and that this demo does not send it', () => {
  const entry = ALSO_AVAILABLE.find((item) => item.id === 'level-2-3-data');
  assert.ok(entry, 'Level 2 and 3 is listed');
  assert.doesNotMatch(entry.reason, /must be sent/, 'the data is optional, not required on every sale');
  assert.match(entry.reason, /can lower card costs/);
  assert.match(entry.reason, /Braintree support confirms eligibility/);
  assert.match(entry.reason, /This demo does not send it\./);
});
