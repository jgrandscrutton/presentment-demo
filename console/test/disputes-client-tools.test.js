'use strict';

// Disputes page client tests: the check and sample-notification tools and the focus they hand back. The fake DOM and the page harness are in support/disputes-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createHarness,
  settle,
} = require('./support/disputes-harness');

test('the check button gets focus back when it re-enables', async () => {
  const harness = createHarness();
  await harness.ready();
  const checkButton = harness.document.getElementById('check-disputes-button');
  checkButton.focus();

  await checkButton.dispatch('click');
  await settle();

  assert.equal(checkButton.disabled, false);
  assert.equal(harness.document.activeElement, checkButton);
  const panel = harness.document.getElementById('check-disputes-status');
  assert.equal(panel.children[0].attributes.get('aria-hidden'), 'true', 'the panel glyph is hidden');
});

test('the check button does not take focus back once the presenter has moved on', async () => {
  const harness = createHarness();
  await harness.ready();
  const checkButton = harness.document.getElementById('check-disputes-button');
  const elsewhere = harness.document.createElement('button');
  harness.document.body.append(elsewhere);
  checkButton.focus();

  const run = checkButton.dispatch('click');
  elsewhere.focus();
  await run;
  await settle();

  assert.equal(harness.document.activeElement, elsewhere);
});

test('the sample submit gets focus back when it re-enables', async () => {
  const harness = createHarness();
  await harness.ready();
  const sampleForm = harness.document.getElementById('sample-webhook-form');
  const submit = sampleForm.querySelector('button[type="submit"]');
  submit.focus();

  await sampleForm.dispatch('submit');
  await settle();

  assert.equal(submit.disabled, false);
  assert.equal(harness.document.activeElement, submit);
});

test('a re-check reports new disputes apart from status updates on known ones', async () => {
  const harness = createHarness();
  await harness.ready();
  harness.setCheckResult({
    checkedTransactions: 2,
    found: 2,
    recorded: 2,
    newDisputes: 0,
    statusUpdates: 2,
    failedSearches: 0,
  });
  await harness.document.getElementById('check-disputes-button').dispatch('click');
  await settle();

  const panel = harness.document.getElementById('check-disputes-status');
  assert.equal(
    panel.children[1].textContent,
    'Checked 2 recent sales. Found 2 disputes: 0 new, 2 with a status update. Nothing was changed in Braintree.'
  );
});
