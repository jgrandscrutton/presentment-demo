'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class FakeElement {
  constructor() {
    this.dataset = {};
    this.disabled = false;
    this.hidden = false;
    this.open = false;
    this.placeholder = '';
    this.textContent = '';
    this.value = '';
    this.listeners = new Map();
    this.selectors = new Map();
    this.operationButtons = [];
    this.attributes = new Map();
  }

  addEventListener(type, handler) {
    this.listeners.set(type, handler);
  }

  dispatch(type) {
    return this.listeners.get(type)?.({ preventDefault() {} });
  }

  querySelector(selector) {
    return this.selectors.get(selector) || null;
  }

  querySelectorAll(selector) {
    return selector === '[data-operation]' ? this.operationButtons : [];
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  focus() {}
}

function response(status, payload, { readable = true } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      if (!readable) throw new SyntaxError('unreadable response');
      return structuredClone(payload);
    },
  };
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

function createLogClientHarness(actionOutcome, { confirmReset = true, hash = '', linkedEntry = null, search = '', liveTransaction = null } = {}) {
  const assigned = [];
  const entry = new FakeElement();
  entry.dataset.eventId = 'event-123';
  entry.dataset.operable = 'true';

  const status = new FakeElement();
  const controls = new FakeElement();
  controls.hidden = true;
  const noActions = new FakeElement();
  noActions.hidden = true;
  const button = new FakeElement();
  button.dataset.operation = 'void';
  entry.operationButtons = [button];

  entry.selectors.set('[data-live-status]', status);
  entry.selectors.set('[data-action-controls]', controls);
  entry.selectors.set('[data-no-actions]', noActions);
  for (const action of ['capture', 'void', 'settle', 'refund']) {
    const group = new FakeElement();
    group.hidden = true;
    entry.selectors.set(`[data-action-group="${action}"]`, group);
    entry.selectors.set(`[data-action-amount="${action}"]`, new FakeElement());
    entry.selectors.set(`[data-maximum-copy="${action}"]`, new FakeElement());
  }

  const resetPanel = new FakeElement();
  const resetButton = new FakeElement();
  resetButton.dataset.resetEndpoint = '/demo/log/reset';
  resetButton.dataset.resetConfirmation = 'clear-local-demo-events';
  const resetStatus = new FakeElement();

  const calls = [];
  const confirmations = [];
  let reloads = 0;
  async function fetch(url, options = {}) {
    calls.push({
      url,
      method: options.method || 'GET',
      headers: structuredClone(options.headers || {}),
      body: typeof options.body === 'string' ? JSON.parse(options.body) : null,
    });
    if (url.endsWith('/status')) {
      return response(200, {
        success: true,
        transaction: liveTransaction || {
          id: 'txn-123',
          status: 'authorized',
          currencyIsoCode: 'CAD',
        },
        actions: {
          capture: { allowed: true, maximumAmount: '10.00' },
          void: { allowed: true },
          settle: { allowed: false },
          refund: { allowed: false },
        },
      });
    }

    if (url === '/demo/log/reset') {
      if (actionOutcome === 'reset-success') {
        return response(200, {
          success: true,
          clearedLocalEvents: 4,
          braintreeObjectsChanged: false,
        });
      }
      if (actionOutcome === 'reset-unreadable') {
        return response(200, null, { readable: false });
      }
      if (actionOutcome === 'reset-error') {
        return response(500, {
          success: false,
          error: {
            message: 'Local demo history could not be cleared. Nothing in Braintree was changed.',
          },
        });
      }
      throw new Error('reset connection closed');
    }

    if (actionOutcome === 'transport-error') {
      throw new Error('connection closed');
    }
    if (actionOutcome === 'unreadable') {
      return response(200, null, { readable: false });
    }
    if (actionOutcome === 'retry-unsafe') {
      return response(502, {
        success: false,
        retrySafe: false,
        error: { message: 'The action outcome is unknown. Do not retry.' },
      });
    }
    if (actionOutcome === 'retry-safe') {
      return response(400, {
        success: false,
        retrySafe: true,
        error: { message: 'Choose a valid amount and try again.' },
      });
    }
    throw new Error(`Unexpected action outcome ${actionOutcome}`);
  }

  const source = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'scripts', 'demo-log.js'),
    'utf8'
  );
  vm.runInNewContext(source, {
    document: {
      getElementById(id) {
        return linkedEntry && linkedEntry.id === id ? linkedEntry : null;
      },
      querySelector(selector) {
        if (selector === '[data-local-reset]') return resetPanel;
        if (selector === '[data-local-reset-button]') return resetButton;
        if (selector === '#local-reset-status') return resetStatus;
        return null;
      },
      querySelectorAll(selector) {
        return selector === '.transaction-log-entry[data-operable="true"]'
          ? [entry]
          : [];
      },
    },
    fetch,
    window: {
      confirm(message) {
        confirmations.push(message);
        return confirmReset;
      },
      location: {
        hash,
        search,
        pathname: '/demo/log',
        assign(url) {
          assigned.push(url);
        },
        reload() {
          reloads += 1;
        },
      },
    },
    console,
    encodeURIComponent,
    JSON,
    URLSearchParams,
  });

  return {
    button,
    calls,
    confirmations,
    controls,
    entry,
    noActions,
    resetButton,
    resetPanel,
    resetStatus,
    status,
    get reloads() {
      return reloads;
    },
    assigned,
    async open() {
      entry.open = true;
      entry.dispatch('toggle');
      await tick();
      await tick();
    },
    async act() {
      button.dispatch('click');
      await tick();
      await tick();
    },
    async reset() {
      resetButton.dispatch('click');
      await tick();
      await tick();
    },
  };
}

test('log loads live Braintree state lazily when an operable row is expanded', async () => {
  const harness = createLogClientHarness('retry-safe');

  assert.equal(harness.calls.length, 0);
  assert.equal(harness.button.disabled, true);
  await harness.open();

  assert.equal(harness.calls.length, 1);
  assert.match(harness.calls[0].url, /event-123\/status$/);
  assert.equal(harness.controls.hidden, false);
  assert.equal(harness.button.disabled, false);
  assert.match(harness.status.textContent, /Authorised.*2 actions available/);
});

test('a refunded payment says so in its live status, not only its settled state', async () => {
  const harness = createLogClientHarness('retry-safe', {
    liveTransaction: {
      id: 'txn-123',
      status: 'settled',
      currencyIsoCode: 'CAD',
      refundIds: ['refund-1'],
    },
  });
  await harness.open();

  assert.match(harness.status.textContent, /^Live status: Settled and refunded\. \d+ actions? available\.$/);
});

for (const outcome of ['transport-error', 'unreadable', 'retry-unsafe']) {
  test(`${outcome} after an action request keeps every lifecycle control locked`, async () => {
    const harness = createLogClientHarness(outcome);
    await harness.open();
    await harness.act();

    assert.equal(harness.calls.length, 2);
    assert.equal(harness.calls[1].method, 'POST');
    assert.equal(harness.controls.hidden, true);
    assert.equal(harness.button.disabled, true);
    assert.match(harness.status.textContent, /do not retry/i);
    assert.equal(harness.reloads, 0);
  });
}

test('an explicitly retry-safe action validation failure re-enables the controls', async () => {
  const harness = createLogClientHarness('retry-safe');
  await harness.open();
  await harness.act();

  assert.equal(harness.controls.hidden, false);
  assert.equal(harness.button.disabled, false);
  assert.match(harness.status.textContent, /valid amount/i);
  assert.equal(harness.reloads, 0);
});

test('local reset cancellation names the boundary and makes no request', async () => {
  const harness = createLogClientHarness('reset-success', { confirmReset: false });

  await harness.reset();

  assert.equal(harness.calls.length, 0);
  assert.equal(harness.reloads, 0);
  assert.equal(harness.resetButton.disabled, false);
  assert.equal(harness.confirmations.length, 1);
  assert.match(
    harness.confirmations[0],
    /transactions, subscriptions, customers, payment methods, or disputes/i
  );
  assert.match(harness.resetStatus.textContent, /cancelled.*nothing changed/i);
});

test('confirmed local reset sends the exact guarded JSON request and reloads on success', async () => {
  const harness = createLogClientHarness('reset-success');

  await harness.reset();

  assert.equal(harness.calls.length, 1);
  assert.deepEqual(harness.calls[0], {
    url: '/demo/log/reset',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Demo-Reset-Confirmation': 'clear-local-demo-events',
    },
    body: { scope: 'local_event_store' },
  });
  assert.equal(harness.reloads, 1);
  assert.equal(harness.resetButton.disabled, true);
  assert.equal(harness.resetPanel.attributes.has('aria-busy'), false);
  assert.equal(harness.resetStatus.dataset.state, 'success');
  assert.match(harness.resetStatus.textContent, /4 local events cleared/i);
  assert.match(harness.resetStatus.textContent, /Braintree objects are unchanged/i);
});

for (const outcome of ['reset-error', 'reset-unreadable', 'reset-transport']) {
  test(`${outcome} keeps the local reset retryable and never reloads`, async () => {
    const harness = createLogClientHarness(outcome);

    await harness.reset();

    assert.equal(harness.calls.length, 1);
    assert.equal(harness.reloads, 0);
    assert.equal(harness.resetButton.disabled, false);
    assert.equal(harness.resetPanel.attributes.has('aria-busy'), false);
    assert.equal(harness.resetStatus.dataset.state, 'error');
    assert.match(harness.resetStatus.textContent, /Nothing in Braintree was changed/i);
  });
}

test('a next-step link from the runner opens and scrolls to its payment row in Activity', () => {
  let scrolled = false;
  const linkedEntry = {
    id: 'event-event-proof-1',
    tagName: 'DETAILS',
    open: false,
    scrollIntoView() {
      scrolled = true;
    },
  };

  createLogClientHarness('reset-success', { hash: '#event-event-proof-1', linkedEntry });

  assert.equal(linkedEntry.open, true);
  assert.equal(scrolled, true);
});

test('a log without a matching hash leaves every row closed', () => {
  const linkedEntry = { id: 'event-proof-1', tagName: 'DETAILS', open: false };

  const harness = createLogClientHarness('reset-success', { hash: '#event-unknown', linkedEntry });

  assert.equal(linkedEntry.open, false);
  assert.equal(harness.entry.open, false, 'the operable row stays closed');
});

test('without a hash no payment row opens, so the list starts closed', () => {
  const linkedEntry = { id: 'event-proof-1', tagName: 'DETAILS', open: false, scrollIntoView() {} };

  const harness = createLogClientHarness('reset-success', { hash: '', linkedEntry });

  assert.equal(linkedEntry.open, false);
  assert.equal(harness.entry.open, false, 'the operable row the script iterates stays closed');
});

test('a malformed event fragment does not throw and the Gateway filter is still wired', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'scripts', 'demo-log.js'),
    'utf8'
  );
  const gateway = new FakeElement();
  const form = new FakeElement();
  form.selectors.set('select[name="gateway"]', gateway);
  const windowListeners = new Map();
  assert.doesNotThrow(() => vm.runInNewContext(source, {
    document: {
      documentElement: {
        getAttribute(name) {
          return name === 'data-audience' ? 'business' : null;
        },
      },
      getElementById: () => {
        throw new Error('getElementById must not be reached with a malformed id');
      },
      querySelector: (selector) => (selector === '.log-filters' ? form : null),
      querySelectorAll: () => [],
    },
    fetch: async () => response(200, { success: true }),
    window: {
      location: { hash: '#event-%E0', search: '' },
      addEventListener(type, handler) {
        windowListeners.set(type, handler);
      },
    },
    console,
    decodeURIComponent,
  }));

  form.dispatch('submit');
  assert.equal(gateway.disabled, true, 'business submit still leaves the gateway out');
});

test('a linked event opens its own row only', () => {
  const linkedEntry = { id: 'event-older-payment', tagName: 'DETAILS', open: false, scrollIntoView() {} };

  createLogClientHarness('reset-success', { hash: '#event-older-payment', linkedEntry });

  assert.equal(linkedEntry.open, true);
});

test('a hash whose row is hidden by the payments view reloads once with view=all', () => {
  const harness = createLogClientHarness('reset-success', {
    hash: '#event-route-1',
    search: '?gateway=gateway-current&currency=GBP',
  });

  assert.deepEqual(harness.assigned, [
    '/demo/log?gateway=gateway-current&currency=GBP&view=all#event-route-1',
  ]);
});

test('a hidden hash never navigates again once view is already all', () => {
  const harness = createLogClientHarness('reset-success', {
    hash: '#event-route-1',
    search: '?view=all',
  });

  assert.deepEqual(harness.assigned, []);
});

test('a linked row that is rendered does not trigger a view change', () => {
  const linkedEntry = { id: 'event-visible-1', tagName: 'DETAILS', open: false, scrollIntoView() {} };
  const harness = createLogClientHarness('reset-success', {
    hash: '#event-visible-1',
    linkedEntry,
  });

  assert.equal(linkedEntry.open, true);
  assert.deepEqual(harness.assigned, []);
});

test('business view leaves the hidden gateway filter out of the request; technical view keeps it', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'scripts', 'demo-log.js'),
    'utf8'
  );
  for (const [audience, expectDisabled] of [['business', true], ['technical', false]]) {
    const gateway = new FakeElement();
    gateway.value = 'gateway-historical';
    const form = new FakeElement();
    form.selectors.set('select[name="gateway"]', gateway);
    vm.runInNewContext(source, {
      document: {
        documentElement: {
          getAttribute(name) {
            return name === 'data-audience' ? audience : null;
          },
        },
        getElementById: () => null,
        querySelector: (selector) => (selector === '.log-filters' ? form : null),
        querySelectorAll: () => [],
      },
      fetch: async () => response(200, { success: true }),
      window: { location: { hash: '', search: '' } },
    });
    form.dispatch('submit');
    assert.equal(gateway.disabled, expectDisabled, `${audience} view`);
  }
});

test('a back-forward cache restore re-enables the hidden gateway filter', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'scripts', 'demo-log.js'),
    'utf8'
  );
  const gateway = new FakeElement();
  const form = new FakeElement();
  form.selectors.set('select[name="gateway"]', gateway);
  const windowListeners = new Map();
  vm.runInNewContext(source, {
    document: {
      documentElement: {
        getAttribute(name) {
          return name === 'data-audience' ? 'business' : null;
        },
      },
      getElementById: () => null,
      querySelector: (selector) => (selector === '.log-filters' ? form : null),
      querySelectorAll: () => [],
    },
    fetch: async () => response(200, { success: true }),
    window: {
      location: { hash: '', search: '' },
      addEventListener(type, handler) {
        windowListeners.set(type, handler);
      },
    },
  });

  form.dispatch('submit');
  assert.equal(gateway.disabled, true, 'business submit leaves the gateway out');
  assert.equal(typeof windowListeners.get('pageshow'), 'function');

  windowListeners.get('pageshow')({ persisted: true });
  assert.equal(gateway.disabled, false, 'restored page has an enabled gateway filter');
});

test('the gateway filter script tolerates a browser without window listeners', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'scripts', 'demo-log.js'),
    'utf8'
  );
  const form = new FakeElement();
  assert.doesNotThrow(() => vm.runInNewContext(source, {
    document: {
      getElementById: () => null,
      querySelector: (selector) => (selector === '.log-filters' ? form : null),
      querySelectorAll: () => [],
    },
    fetch: async () => response(200, { success: true }),
    window: { location: { hash: '', search: '' } },
  }));
});
