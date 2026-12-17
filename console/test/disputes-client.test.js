'use strict';

// Disputes page client tests: the inbox, polling, card rebuilds and what each card shows. The fake DOM and the page harness are in support/disputes-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  controls,
  createHarness,
  disputeRow,
  settle,
} = require('./support/disputes-harness');

test('dispute polling renders actionable cards and reuses cached live status', async () => {
  const harness = createHarness();
  await harness.ready();

  assert.equal(harness.list.children.length, 1);
  assert.equal(harness.empty.hidden, true);
  const initial = controls(harness.card());
  assert.equal(initial.accept.disabled, false);
  assert.equal(initial.evidence.disabled, false);
  // Finalise waits for evidence this card has added: a fresh open dispute cannot be finalised yet.
  assert.equal(initial.finalize.disabled, true);
  assert.match(initial.status.textContent, /actions are available/i);
  assert.match(initial.status.textContent, /finalise unlocks after you add text evidence/i);
  assert.equal(harness.calls.filter((call) => call.url.endsWith('/status')).length, 1);

  await harness.poll();

  assert.equal(harness.calls.filter((call) => call.url === '/api/demo/webhooks/activity').length, 2);
  assert.equal(harness.calls.filter((call) => call.url.endsWith('/status')).length, 1);
  assert.equal(controls(harness.card()).accept.disabled, false);
});

test('polling preserves a focused evidence draft and its card', async () => {
  const harness = createHarness();
  await harness.ready();
  const originalCard = harness.card();
  const evidence = controls(originalCard).evidence;
  evidence.value = 'presenter draft';
  evidence.focus();

  await harness.poll();

  assert.equal(harness.card(), originalCard);
  assert.equal(evidence.value, 'presenter draft');
  assert.equal(harness.pollingStatus.textContent, '1 dispute');
});

test('a changed dispute rebuilds its card without losing focus, the draft or enabled controls', async () => {
  const harness = createHarness();
  await harness.ready();
  const originalCard = harness.card();
  const original = controls(originalCard);
  original.evidence.value = 'draft text';
  original.evidence.focus();

  harness.setDisputes([disputeRow({ amount: '12.00' })]);
  await harness.poll();

  assert.notEqual(harness.card(), originalCard, 'the changed dispute is rebuilt');
  const rebuilt = controls(harness.card());
  assert.equal(rebuilt.evidence.value, 'draft text');
  assert.equal(harness.document.activeElement, rebuilt.evidence, 'focus moves with the draft');
  assert.equal(rebuilt.evidence.disabled, false);
  assert.equal(rebuilt.accept.disabled, false, 'the rebuilt card keeps its allowed actions');
});

test('a dispute arriving above leaves the focused card where it is', async () => {
  const harness = createHarness();
  await harness.ready();
  const first = harness.card();
  const focused = controls(first).evidence;
  focused.focus();

  harness.setDisputes([
    disputeRow({ eventId: 'webhook-event-2', disputeId: 'dispute-2' }),
    disputeRow(),
  ]);
  await harness.poll();

  assert.equal(harness.list.children.length, 2);
  assert.equal(harness.list.children[1], first, 'the focused card is not moved or replaced');
  assert.equal(harness.document.activeElement, focused);
  assert.equal(focused.disabled, false);
});

test('sample disputes offer no action control and are never sent to Braintree', async () => {
  const harness = createHarness();
  harness.setDisputes([disputeRow({
    eventId: 'sample-1',
    sample: true,
    source: 'sample',
    linked: true,
  })]);
  await harness.ready();
  await harness.poll();

  const card = harness.card();
  const sample = controls(card);
  assert.equal(card.dataset.source, 'sample');
  // A sample offers no way to act: no action control, no evidence form, at all.
  assert.equal(card.querySelectorAll('[data-dispute-action]').length, 0);
  assert.equal(card.querySelectorAll('button').length, 0);
  assert.equal(card.querySelectorAll('textarea').length, 0);
  assert.equal(sample.evidence, null);
  assert.match(sample.status.textContent, /sample only/i);
  assert.equal(harness.calls.filter((call) => call.url.includes('/sample-1/')).length, 0);
});

test('unlinked disputes offer no action control and are never sent to Braintree', async () => {
  const harness = createHarness();
  harness.setDisputes([disputeRow({ eventId: 'unlinked-1', linked: false })]);
  await harness.ready();
  await harness.poll();

  const card = harness.card();
  // The server refuses unlinked disputes, so the card offers no way to act at all.
  assert.equal(card.dataset.linked, 'false');
  assert.equal(card.querySelectorAll('[data-dispute-action]').length, 0);
  assert.equal(card.querySelectorAll('button').length, 0);
  assert.equal(card.querySelectorAll('textarea').length, 0);
  assert.equal(
    controls(card).status.textContent,
    'Not linked to a sale made in this demo, so it is read-only.'
  );
  assert.equal(harness.calls.filter((call) => call.url.includes('/unlinked-1/')).length, 0);
});

test('a dispute that becomes unlinked on a refresh is rebuilt without action controls', async () => {
  const harness = createHarness();
  await harness.ready();
  const linkedCard = harness.card();
  assert.equal(controls(linkedCard).accept.disabled, false);

  harness.setDisputes([disputeRow({ linked: false })]);
  await harness.poll();

  const card = harness.card();
  assert.notEqual(card, linkedCard, 'the changed dispute is rebuilt');
  assert.equal(card.querySelectorAll('[data-dispute-action]').length, 0);
  assert.equal(card.querySelectorAll('button').length, 0);
  assert.match(controls(card).status.textContent, /read-only/i);
});

test('a focused evidence summary keeps focus when its dispute is rebuilt', async () => {
  const harness = createHarness();
  await harness.ready();
  const originalCard = harness.card();
  const toggle = originalCard.querySelector('[data-focus-key="evidence-toggle"]');
  toggle.focus();

  harness.setDisputes([disputeRow({ amount: '12.00' })]);
  await harness.poll();

  const rebuiltToggle = harness.card().querySelector('[data-focus-key="evidence-toggle"]');
  assert.notEqual(harness.card(), originalCard, 'the changed dispute is rebuilt');
  assert.equal(harness.document.activeElement, rebuiltToggle, 'focus returns to the summary');
});

test('the evidence caret position survives a rebuild of a changed dispute', async () => {
  const harness = createHarness();
  await harness.ready();
  const original = controls(harness.card());
  original.evidence.value = 'draft text';
  original.evidence.selectionStart = 4;
  original.evidence.selectionEnd = 4;
  original.evidence.focus();

  harness.setDisputes([disputeRow({ amount: '12.00' })]);
  await harness.poll();

  const rebuilt = controls(harness.card());
  assert.equal(harness.document.activeElement, rebuilt.evidence);
  assert.equal(rebuilt.evidence.selectionStart, 4);
  assert.equal(rebuilt.evidence.selectionEnd, 4);
});

test('each dispute control is described by its own card title', async () => {
  const harness = createHarness();
  harness.setDisputes([
    disputeRow(),
    disputeRow({ eventId: 'webhook-event-2', disputeId: 'dispute-2', disputeReason: 'duplicate' }),
  ]);
  await harness.ready();
  await harness.poll();

  const [first, second] = harness.list.children;
  const firstTitle = first.querySelector('[data-dispute-title]');
  const secondTitle = second.querySelector('[data-dispute-title]');
  assert.notEqual(firstTitle.id, secondTitle.id);
  assert.equal(
    controls(first).accept.attributes.get('aria-describedby'),
    firstTitle.id
  );
  assert.equal(
    controls(second).accept.attributes.get('aria-describedby'),
    secondTitle.id
  );
});

test('a held result carries over when its dispute is rebuilt', async () => {
  const harness = createHarness();
  await harness.ready();
  const original = harness.card();
  await controls(original).accept.dispatch('click');
  await settle();

  harness.setDisputes([disputeRow({ amount: '12.00' })]);
  await harness.poll();

  const rebuilt = harness.card();
  assert.notEqual(rebuilt, original, 'the changed dispute is rebuilt');
  assert.equal(controls(rebuilt).status.textContent, 'Dispute accepted.');
});

test('status glyphs are hidden from assistive technology in the rendered markup', async () => {
  const harness = createHarness();
  await harness.ready();
  const badge = harness.card().querySelector('[data-dispute-status]');
  const icon = badge.children[0];
  assert.equal(icon.className, 'status-icon');
  assert.equal(icon.attributes.get('aria-hidden'), 'true');
  assert.equal(badge.children[1].textContent, 'Open');
});

test('an accepted dispute has a neutral status, and only a lost one is red', async () => {
  const accepted = createHarness();
  accepted.setLiveStatus('accepted');
  await accepted.ready();
  const acceptedBadge = accepted.card().querySelector('[data-dispute-status]');
  assert.equal(acceptedBadge.children[1].textContent, 'Accepted');
  assert.equal(acceptedBadge.children[0].textContent, '–');
  assert.doesNotMatch(acceptedBadge.className, /status--failed/);

  const lost = createHarness();
  lost.setLiveStatus('lost');
  await lost.ready();
  const lostBadge = lost.card().querySelector('[data-dispute-status]');
  assert.equal(lostBadge.children[1].textContent, 'Lost');
  assert.match(lostBadge.className, /status--failed/);
});

test('a read-only dispute hides the evidence disclosure, and an open one shows it', async () => {
  const open = createHarness();
  await open.ready();
  assert.equal(open.card().querySelector('[data-dispute-evidence]').hidden, false);

  const won = createHarness();
  won.setLiveStatus('won');
  await won.ready();
  const card = won.card();
  assert.equal(card.querySelector('[data-dispute-evidence]').hidden, true, 'read-only: no evidence disclosure');
  assert.equal(controls(card).accept.disabled, true);
  assert.match(controls(card).status.textContent, /read-only: this dispute is won/i);
});

test('a linked dispute names its sale and links to it in Activity', async () => {
  const harness = createHarness({ saleTitles: { 'gbp-dispute': 'GBP chargeback dispute' } });
  await harness.ready();
  harness.setDisputes([disputeRow({ saleEventId: 'sale-event-1', saleScenarioId: 'gbp-dispute', transactionId: 'sale7kq2' })]);
  await harness.poll();

  const card = harness.card();
  assert.match(card.querySelector('[data-dispute-meta]').textContent, / · GBP chargeback dispute · Sale ref 7KQ2$/);
  const link = card.querySelector('[data-dispute-sale-link]');
  assert.equal(link.textContent, 'Open this payment in Activity');
  assert.equal(link.href, '/demo/log#event-sale-event-1');
});

test('a sale with an unknown preset is named generically, and a card without a sale id has no link', async () => {
  const harness = createHarness({ saleTitles: {} });
  await harness.ready();
  harness.setDisputes([disputeRow({ saleEventId: 'sale-event-2', saleScenarioId: 'retired-preset', transactionId: 'sale7kq2' })]);
  await harness.poll();
  const card = harness.card();
  assert.match(card.querySelector('[data-dispute-meta]').textContent, / · Sale made in this demo · Sale ref 7KQ2$/);
  assert.ok(card.querySelector('[data-dispute-sale-link]'), 'the sale id is known, so the link stays');

  harness.setDisputes([disputeRow({ saleScenarioId: 'gbp-dispute' })]);
  await harness.poll();
  assert.equal(harness.card().querySelector('[data-dispute-sale-link]'), null, 'no sale id, no link');
});

test('a reloaded page keeps finalise open when this app already recorded evidence', async () => {
  const harness = createHarness({ evidenceSubmitted: true });
  await harness.ready();
  const cardControls = controls(harness.card());

  assert.equal(cardControls.finalize.disabled, false, 'finalise is open after a reload');
  assert.equal(cardControls.status.textContent, 'Actions are available for this open dispute.');
  assert.equal(harness.card().querySelector('[data-dispute-evidence]').hidden, false, 'evidence stays open to add more');
});

test('two disputes from the same sale preset in the same minute carry different sale references', async () => {
  const harness = createHarness({ saleTitles: { 'gbp-dispute': 'GBP chargeback dispute' } });
  await harness.ready();
  const sameMinute = '2026-12-02T09:38:00.000Z';
  harness.setDisputes([
    disputeRow({
      eventId: 'webhook-event-1',
      disputeId: 'dispute-1',
      receivedAt: sameMinute,
      saleEventId: 'sale-event-1',
      saleScenarioId: 'gbp-dispute',
      transactionId: 'sale7kq2',
    }),
    disputeRow({
      eventId: 'webhook-event-2',
      disputeId: 'dispute-2',
      receivedAt: sameMinute,
      saleEventId: 'sale-event-2',
      saleScenarioId: 'gbp-dispute',
      transactionId: 'sale9xw4',
    }),
  ]);
  await harness.poll();

  const first = harness.list.children[0].querySelector('[data-dispute-meta]').textContent;
  const second = harness.list.children[1].querySelector('[data-dispute-meta]').textContent;
  assert.match(first, / · GBP chargeback dispute · Sale ref 7KQ2$/);
  assert.match(second, / · GBP chargeback dispute · Sale ref 9XW4$/);
  assert.notEqual(first, second);
});

test('the inbox counts real disputes apart from samples, and a sample is never named as a sale', async () => {
  const harness = createHarness();
  await harness.ready();
  harness.setDisputes([
    disputeRow(),
    disputeRow({
      eventId: 'sample-1',
      disputeId: 'sample-dispute-1',
      sample: true,
      source: 'sample',
      linked: true,
      saleEventId: 'sale-event-3',
      saleScenarioId: 'gbp-dispute',
    }),
  ]);
  await harness.poll();

  assert.equal(harness.pollingStatus.textContent, '1 dispute · 1 sample');
  const sample = harness.list.children[1];
  assert.match(sample.querySelector('[data-dispute-meta]').textContent, / · Sample, not a real sale$/);
  assert.equal(sample.querySelector('[data-dispute-sale-link]'), null, 'a sample never links to a sale');
});
