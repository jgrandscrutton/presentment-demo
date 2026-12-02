'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class FakeElement {
  constructor(tagName, document) {
    this.tagName = String(tagName || 'div').toUpperCase();
    this.ownerDocument = document;
    this.parentNode = null;
    this.children = [];
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.className = '';
    this.hidden = false;
    this.id = '';
    this.textContent = '';
    this.value = '';
    this.disabled = false;
  }

  get disabled() {
    return this._disabled;
  }

  // Browsers move focus to the body when the focused control is disabled.
  set disabled(value) {
    this._disabled = value === true;
    if (this._disabled && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }

  append(...children) {
    for (const child of children) {
      child.parentNode = this;
      this.children.push(child);
    }
  }

  replaceChildren(...children) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...children);
  }

  insertBefore(child, reference) {
    child.remove();
    child.parentNode = this;
    const index = reference ? this.children.indexOf(reference) : -1;
    if (index === -1) this.children.push(child);
    else this.children.splice(index, 0, child);
  }

  remove() {
    const parent = this.parentNode;
    if (parent) parent.children = parent.children.filter((candidate) => candidate !== this);
    this.parentNode = null;
  }

  addEventListener(type, handler) {
    this.listeners.set(type, handler);
  }

  dispatch(type) {
    if (type === 'click' && this.disabled) return undefined;
    return this.listeners.get(type)?.({ preventDefault() {} });
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  focus() {
    // A disabled control cannot take focus.
    if (this.disabled) return;
    this.ownerDocument.activeElement = this;
  }

  contains(candidate) {
    if (candidate === this) return true;
    return this.children.some((child) => child.contains(candidate));
  }

  matches(selector) {
    if (selector === 'button') return this.tagName === 'BUTTON';
    if (selector === 'textarea') return this.tagName === 'TEXTAREA';
    if (selector === 'button[type="submit"]') {
      return this.tagName === 'BUTTON' && this.attributes.get('type') === 'submit';
    }
    const dataMatch = selector.match(/^\[data-([a-z-]+)(?:="([^"]+)")?\]$/);
    if (!dataMatch) return false;
    const key = dataMatch[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (!Object.hasOwn(this.dataset, key)) return false;
    return dataMatch[2] === undefined || this.dataset[key] === dataMatch[2];
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const selectors = selector.split(',').map((entry) => entry.trim());
    const matches = [];
    const visit = (element) => {
      for (const child of element.children) {
        if (selectors.some((candidate) => child.matches(candidate))) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }
}

class FakeTextAreaElement extends FakeElement {
  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

class FakeDocument {
  constructor() {
    this.activeElement = null;
    this.elements = new Map();
    this.body = new FakeElement('body', this);
    this.activeElement = this.body;
  }

  register(id, tagName = 'div') {
    const element = this.createElement(tagName);
    element.id = id;
    this.elements.set(id, element);
    return element;
  }

  getElementById(id) {
    return this.elements.get(id) || null;
  }

  createElement(tagName) {
    return String(tagName).toLowerCase() === 'textarea'
      ? new FakeTextAreaElement(tagName, this)
      : new FakeElement(tagName, this);
  }
}

function response(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return structuredClone(payload);
    },
  };
}

function disputeRow(overrides = {}) {
  return {
    eventId: 'webhook-event-1',
    receivedAt: '2026-11-02T12:00:00.000Z',
    webhookKind: 'dispute_opened',
    disputeId: 'dispute-1',
    disputeStatus: 'open',
    disputeReason: 'fraud',
    transactionId: 'transaction-1',
    merchantAccountId: 'usd-sales',
    amount: '10.00',
    currency: 'USD',
    linked: true,
    ...overrides,
  };
}

// Mirrors the server: finalise needs text evidence this app recorded.
function liveStatus(status = 'open', evidenceSubmitted = false) {
  const allowed = status === 'open';
  return {
    success: true,
    dispute: { id: 'dispute-1', status },
    actions: {
      status,
      evidenceSubmitted,
      accept: { allowed },
      evidence: { allowed },
      finalize: { allowed: allowed && evidenceSubmitted },
    },
  };
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function settle() {
  for (let index = 0; index < 5; index += 1) await tick();
}

const REFUSAL = 'Braintree will not accept this dispute right now. Refresh the status and try again.';

function createHarness({
  actionOutcome = 'success',
  confirm = true,
  saleTitles = {},
  holdActions = false,
  evidenceSubmitted = false,
} = {}) {
  const document = new FakeDocument();
  const list = document.register('dispute-list');
  // The server renders sale titles onto the list; the script reads them once at load.
  list.dataset.saleTitles = JSON.stringify(saleTitles);
  const empty = document.register('empty-disputes');
  const pollingStatus = document.register('polling-status');
  const actionStatus = document.register('dispute-action-status');
  const checkButton = document.register('check-disputes-button', 'button');
  checkButton.dataset.endpoint = '/demo/disputes/check';
  document.register('check-disputes-status');
  const sampleForm = document.register('sample-webhook-form', 'form');
  sampleForm.dataset.endpoint = '/demo/disputes/sample-webhook';
  const sampleSubmit = document.createElement('button');
  sampleSubmit.setAttribute('type', 'submit');
  sampleForm.append(sampleSubmit);
  document.register('sample-webhook-kind', 'select');
  document.register('sample-webhook-status');
  const calls = [];
  const confirms = [];
  let disputes = [disputeRow()];
  let intervalCallback = null;
  let confirmResult = confirm;
  let outcome = actionOutcome;
  let liveState = 'open';
  let liveEvidence = evidenceSubmitted;
  let checkResult = { success: true, checkedTransactions: 0, found: 0, recorded: 0, newDisputes: 0, statusUpdates: 0, failedSearches: 0 };
  let releaseHeldActions = null;
  const heldActions = holdActions ? new Promise((resolve) => { releaseHeldActions = resolve; }) : null;

  async function fetch(url, options = {}) {
    calls.push({ url, options: structuredClone(options) });
    if (url === '/api/demo/webhooks/activity') {
      return response(200, { success: true, disputes });
    }
    if (url === '/demo/disputes/check') {
      return response(200, structuredClone(checkResult));
    }
    if (url === '/demo/disputes/sample-webhook') {
      return response(200, { success: true, recorded: true });
    }
    if (url.endsWith('/status')) return response(200, liveStatus(liveState, liveEvidence));
    if (heldActions && url.includes('/actions/')) await heldActions;
    if (url.endsWith('/actions/evidence')) {
      return response(200, {
        ...liveStatus('open', true),
        action: 'evidence',
        audit: { persisted: true },
        retrySafe: false,
      });
    }
    if (url.endsWith('/actions/finalize')) {
      return response(200, {
        ...liveStatus('under_review', true),
        action: 'finalize',
        audit: { persisted: true },
        retrySafe: false,
      });
    }
    if (url.endsWith('/actions/accept')) {
      if (outcome === 'retry-unsafe') {
        return response(502, {
          success: false,
          retrySafe: false,
          error: { message: 'The action outcome is unknown. Do not retry.' },
        });
      }
      if (outcome === 'refused') {
        return response(422, { success: false, error: { message: REFUSAL } });
      }
      return response(200, {
        ...liveStatus('accepted'),
        action: 'accept',
        audit: { persisted: true },
        retrySafe: false,
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }

  const source = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'scripts', 'demo-disputes.js'),
    'utf8'
  );
  vm.runInNewContext(source, {
    document,
    fetch,
    HTMLTextAreaElement: FakeTextAreaElement,
    window: {
      confirm(message) {
        confirms.push(message);
        return confirmResult;
      },
      setInterval(callback) {
        intervalCallback = callback;
        return 1;
      },
    },
    console,
    encodeURIComponent,
  });

  return {
    calls,
    confirms,
    document,
    empty,
    list,
    pollingStatus,
    setConfirm(value) {
      confirmResult = value;
    },
    setOutcome(value) {
      outcome = value;
    },
    setDisputes(rows) {
      disputes = rows;
    },
    setLiveStatus(value) {
      liveState = value;
    },
    setEvidenceSubmitted(value) {
      liveEvidence = value === true;
    },
    setCheckResult(payload) {
      checkResult = { success: true, ...payload };
    },
    // Lets a held action finish. Only meaningful with holdActions: true.
    releaseActions() {
      releaseHeldActions?.();
    },
    async ready() {
      await settle();
    },
    async poll() {
      assert.equal(typeof intervalCallback, 'function');
      await intervalCallback();
      await settle();
    },
    card() {
      return list.children[0];
    },
  };
}

function controls(card) {
  return {
    accept: card.querySelector('[data-dispute-action="accept"]'),
    evidence: card.querySelector('[data-evidence-input]'),
    evidenceButton: card.querySelectorAll('[data-dispute-action="evidence"]')
      .find((element) => element.tagName === 'BUTTON'),
    finalize: card.querySelector('[data-dispute-action="finalize"]'),
    status: card.querySelector('[data-action-status]'),
  };
}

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
