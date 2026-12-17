'use strict';

// Test-only fake DOM and fetch() harness for the Disputes page scripts. The
// disputes-client-*.test.js files share it: it runs the console's shared scripts and
// the Disputes page scripts in one vm context, the way the page loads them.

const assert = require('node:assert/strict');
const {
  CONSOLE_SHARED_SCRIPTS,
  DISPUTES_PAGE_SCRIPTS,
  jsonResponse,
  runPublicScripts,
} = require('./browser-scripts');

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
      return jsonResponse(200, { success: true, disputes });
    }
    if (url === '/demo/disputes/check') {
      return jsonResponse(200, structuredClone(checkResult));
    }
    if (url === '/demo/disputes/sample-webhook') {
      return jsonResponse(200, { success: true, recorded: true });
    }
    if (url.endsWith('/status')) return jsonResponse(200, liveStatus(liveState, liveEvidence));
    if (heldActions && url.includes('/actions/')) await heldActions;
    if (url.endsWith('/actions/evidence')) {
      return jsonResponse(200, {
        ...liveStatus('open', true),
        action: 'evidence',
        audit: { persisted: true },
        retrySafe: false,
      });
    }
    if (url.endsWith('/actions/finalize')) {
      return jsonResponse(200, {
        ...liveStatus('under_review', true),
        action: 'finalize',
        audit: { persisted: true },
        retrySafe: false,
      });
    }
    if (url.endsWith('/actions/accept')) {
      if (outcome === 'retry-unsafe') {
        return jsonResponse(502, {
          success: false,
          retrySafe: false,
          error: { message: 'The action outcome is unknown. Do not retry.' },
        });
      }
      if (outcome === 'refused') {
        return jsonResponse(422, { success: false, error: { message: REFUSAL } });
      }
      return jsonResponse(200, {
        ...liveStatus('accepted'),
        action: 'accept',
        audit: { persisted: true },
        retrySafe: false,
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }

  // The shared console scripts load into the same context first, as console/head does in the browser.
  runPublicScripts({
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
  }, [...CONSOLE_SHARED_SCRIPTS, ...DISPUTES_PAGE_SCRIPTS]);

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

module.exports = {
  FakeElement,
  FakeTextAreaElement,
  FakeDocument,
  disputeRow,
  liveStatus,
  tick,
  settle,
  REFUSAL,
  createHarness,
  controls,
};
