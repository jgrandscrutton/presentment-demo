'use strict';

// Disputes page client tests: the accept, evidence and finalise actions, their locks, and focus and live-region outcomes. The fake DOM and the page harness are in support/disputes-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  REFUSAL,
  controls,
  createHarness,
  disputeRow,
  settle,
} = require('./support/disputes-harness');

test('accept requires confirmation and sends only the server-owned event path', async () => {
  const harness = createHarness({ confirm: false });
  await harness.ready();
  const accept = controls(harness.card()).accept;

  await accept.dispatch('click');
  await settle();
  assert.equal(harness.confirms.length, 1);
  assert.equal(harness.calls.filter((call) => call.url.includes('/actions/')).length, 0);

  harness.setConfirm(true);
  await accept.dispatch('click');
  await settle();
  const actionCall = harness.calls.find((call) => call.url.endsWith('/actions/accept'));
  assert.ok(actionCall);
  assert.equal(actionCall.url, '/demo/disputes/webhook-event-1/actions/accept');
  assert.deepEqual(JSON.parse(actionCall.options.body), { confirm: true });
  assert.equal(controls(harness.card()).accept.disabled, true);
});

test('a retry-unsafe action leaves every dispute control locked', async () => {
  const harness = createHarness({ actionOutcome: 'retry-unsafe' });
  await harness.ready();
  const cardControls = controls(harness.card());

  await cardControls.accept.dispatch('click');
  await settle();

  assert.equal(cardControls.accept.disabled, true);
  assert.equal(cardControls.evidence.disabled, true);
  assert.equal(cardControls.evidenceButton.disabled, true);
  assert.equal(cardControls.finalize.disabled, true);
  assert.match(cardControls.status.textContent, /unknown.*do not retry/i);
  assert.equal(
    harness.calls.filter((call) => call.url.endsWith('/status')).length,
    1,
    'retry-unsafe outcomes must not trigger a status refresh that re-enables controls'
  );

  await harness.poll();

  const afterPoll = controls(harness.card());
  assert.match(afterPoll.status.textContent, /unknown.*do not retry/i, 'the do-not-retry message survives a poll');
  assert.doesNotMatch(afterPoll.status.textContent, /actions are available/i);
  assert.equal(afterPoll.accept.disabled, true);
  assert.equal(afterPoll.finalize.disabled, true);
  assert.equal(afterPoll.evidence.disabled, true);
  assert.equal(
    harness.calls.filter((call) => call.url.endsWith('/status')).length,
    1,
    'a locked card is not re-checked on poll'
  );
});

test('a locked card keeps its do-not-retry message when a changed dispute rebuilds it', async () => {
  const harness = createHarness({ actionOutcome: 'retry-unsafe' });
  await harness.ready();
  await controls(harness.card()).accept.dispatch('click');
  await settle();

  harness.setDisputes([disputeRow({ amount: '12.00' })]);
  await harness.poll();

  const rebuilt = controls(harness.card());
  assert.match(rebuilt.status.textContent, /do not retry/i);
  assert.equal(rebuilt.accept.disabled, true);
  assert.equal(rebuilt.evidence.disabled, true);
});

test('an accept confirmation stays on the card through a poll', async () => {
  const harness = createHarness();
  await harness.ready();
  const cardControls = controls(harness.card());

  await cardControls.accept.dispatch('click');
  await settle();
  assert.equal(cardControls.status.textContent, 'Dispute accepted.');

  await harness.poll();
  const afterPoll = controls(harness.card());
  assert.equal(afterPoll.status.textContent, 'Dispute accepted.', 'the poll does not replace the confirmation');
  assert.equal(afterPoll.accept.disabled, true, 'the controls still follow the live status');
});

test('a refused action keeps its reason through the forced refresh and a poll, then the next action clears it', async () => {
  const harness = createHarness({ actionOutcome: 'refused' });
  await harness.ready();
  const cardControls = controls(harness.card());

  await cardControls.accept.dispatch('click');
  await settle();
  assert.equal(cardControls.status.textContent, REFUSAL);
  assert.equal(cardControls.status.dataset.state, 'error');
  assert.equal(
    harness.calls.filter((call) => call.url.endsWith('/status')).length,
    2,
    'the retry-safe refusal still triggers a forced status refresh'
  );

  await harness.poll();
  assert.equal(controls(harness.card()).status.textContent, REFUSAL, 'the poll keeps the reason');

  harness.setOutcome('success');
  assert.equal(controls(harness.card()).accept.disabled, false, 'a retry-safe refusal leaves accept available');
  await controls(harness.card()).accept.dispatch('click');
  await settle();
  assert.equal(controls(harness.card()).status.textContent, 'Dispute accepted.');
  assert.doesNotMatch(controls(harness.card()).status.textContent, /will not accept/);
});

test('an empty evidence submit keeps its prompt through a poll', async () => {
  const harness = createHarness();
  await harness.ready();
  const cardControls = controls(harness.card());

  await cardControls.evidenceButton.dispatch('click');
  await settle();
  assert.equal(cardControls.status.textContent, 'Enter text evidence before submitting.');

  await harness.poll();
  assert.equal(controls(harness.card()).status.textContent, 'Enter text evidence before submitting.');
  assert.equal(harness.calls.filter((call) => call.url.includes('/actions/')).length, 0);
});

test('action outcomes go to the page live region and never to the card or a poll', async () => {
  const harness = createHarness({ actionOutcome: 'refused' });
  await harness.ready();
  const cardControls = controls(harness.card());
  const region = harness.document.getElementById('dispute-action-status');
  assert.equal(region.textContent, '');

  await cardControls.accept.dispatch('click');
  await settle();
  assert.equal(region.textContent, `Fraud: ${REFUSAL}`);
  assert.equal(cardControls.status.attributes.has('role'), false, 'the card status has no live role');
  assert.equal(cardControls.status.attributes.has('aria-live'), false, 'the card status is not live');

  await harness.poll();
  assert.equal(region.textContent, `Fraud: ${REFUSAL}`, 'a poll does not write to the region');
  assert.doesNotMatch(region.textContent, /Checking live/);
});

test('a successful accept is announced once on the page live region', async () => {
  const harness = createHarness();
  await harness.ready();
  const region = harness.document.getElementById('dispute-action-status');

  await controls(harness.card()).accept.dispatch('click');
  await settle();
  assert.equal(region.textContent, 'Fraud: Dispute accepted.');
});

test('focus moves to the card status when the focused accept control is disabled by the action', async () => {
  const harness = createHarness();
  await harness.ready();
  const cardControls = controls(harness.card());
  cardControls.accept.focus();

  await cardControls.accept.dispatch('click');
  await settle();

  assert.equal(cardControls.accept.disabled, true);
  assert.equal(harness.document.activeElement, cardControls.status, 'focus is not left on the body');
  assert.equal(cardControls.status.attributes.get('tabindex'), '-1');
});

test('focus also moves to the card status after a retry-unsafe action locks the card', async () => {
  const harness = createHarness({ actionOutcome: 'retry-unsafe' });
  await harness.ready();
  const cardControls = controls(harness.card());
  cardControls.accept.focus();

  await cardControls.accept.dispatch('click');
  await settle();

  assert.equal(harness.document.activeElement, cardControls.status);
  assert.match(cardControls.status.textContent, /do not retry/i);
});

test('finalise waits for evidence, the form closes once it is added, and finalising removes it', async () => {
  const harness = createHarness();
  await harness.ready();
  const card = harness.card();
  const cardControls = controls(card);
  const disclosure = card.querySelector('[data-dispute-evidence]');
  disclosure.open = true;
  assert.equal(cardControls.finalize.disabled, true, 'no evidence yet');

  cardControls.evidence.value = 'Signed delivery note';
  await cardControls.evidenceButton.dispatch('click');
  await settle();

  assert.equal(cardControls.finalize.disabled, false, 'finalise unlocks once evidence is added');
  assert.equal(disclosure.open, false, 'the form closes after a successful submit');
  assert.equal(cardControls.evidence.value, '', 'the draft is cleared');
  assert.equal(cardControls.status.textContent, 'Evidence added. Finalise it to send it to the bank.');

  await cardControls.finalize.dispatch('click');
  await settle();
  assert.equal(disclosure.hidden, true, 'finalised: the evidence form is hidden');
  assert.equal(cardControls.status.textContent, 'Evidence finalised and sent to the bank.');

  harness.setDisputes([disputeRow({ amount: '12.00' })]);
  await harness.poll();
  assert.equal(harness.card().querySelector('[data-dispute-evidence]').hidden, true, 'a rebuilt card stays finalised');
});

test('a Braintree update during an action says the list refreshes shortly, not that a webhook ran', async () => {
  const harness = createHarness({ holdActions: true });
  await harness.ready();
  const run = controls(harness.card()).accept.dispatch('click');
  await settle();

  await harness.poll();
  assert.equal(harness.pollingStatus.textContent, 'Braintree update received. The list refreshes shortly.');
  assert.doesNotMatch(harness.pollingStatus.textContent, /webhook/i);

  harness.releaseActions();
  await run;
  await settle();
  assert.equal(controls(harness.card()).status.textContent, 'Dispute accepted.');
});
