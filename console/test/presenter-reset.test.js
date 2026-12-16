'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCRIPT_PATH = path.join(__dirname, '..', 'public', 'scripts', 'presenter-reset.js');

class FakeElement {
  constructor() {
    this.listeners = {};
    this.dataset = {};
    this.checked = false;
    this.disabled = false;
    this.textContent = '';
  }

  addEventListener(type, handler) {
    this.listeners[type] = handler;
  }

  async dispatch(type) {
    await this.listeners[type]?.({ type, target: this });
  }
}

function jsonResponse(status, payload, { readable = true } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      if (!readable) throw new SyntaxError('unreadable');
      return structuredClone(payload);
    },
  };
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

function harness(responder) {
  const checkbox = new FakeElement();
  const button = new FakeElement();
  button.disabled = true;
  button.dataset.resetEndpoint = '/demo/log/reset';
  button.dataset.resetConfirmation = 'clear-local-demo-events';
  button.dataset.resetScope = 'local_event_store';
  const status = new FakeElement();
  const selectors = {
    '#presenter-reset-confirm': checkbox,
    '#presenter-reset-button': button,
    '#presenter-reset-status': status,
  };
  const calls = [];
  async function fetch(url, options = {}) {
    calls.push({
      url,
      method: options.method,
      headers: structuredClone(options.headers),
      body: JSON.parse(options.body),
    });
    return responder(url, options);
  }
  vm.runInNewContext(fs.readFileSync(SCRIPT_PATH, 'utf8'), {
    document: {
      querySelector(selector) {
        return selectors[selector] || null;
      },
    },
    fetch,
  });
  return { checkbox, button, status, calls };
}

test('the reset script is a classic script with no module syntax', () => {
  const source = fs.readFileSync(SCRIPT_PATH, 'utf8');
  assert.doesNotMatch(source, /^\s*(import|export)\s/m);
  assert.doesNotMatch(source, /require\(/);
});

test('nothing is sent until the presenter ticks the confirmation box', async () => {
  const env = harness(() => jsonResponse(200, { success: true, clearedLocalEvents: 3 }));
  assert.equal(env.button.disabled, true);

  await env.button.dispatch('click');
  assert.equal(env.calls.length, 0);
  assert.match(env.status.textContent, /Tick the box to confirm/);

  env.checkbox.checked = true;
  await env.checkbox.dispatch('change');
  assert.equal(env.button.disabled, false);
  assert.equal(env.calls.length, 0);
});

test('a confirmed reset posts the exact header and JSON body, then shows a plain success message', async () => {
  const env = harness(() => jsonResponse(200, {
    success: true,
    clearedLocalEvents: 3,
    braintreeObjectsChanged: false,
  }));
  env.checkbox.checked = true;
  await env.checkbox.dispatch('change');
  await env.button.dispatch('click');
  await tick();

  assert.equal(env.calls.length, 1);
  const [call] = env.calls;
  assert.equal(call.url, '/demo/log/reset');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers['X-Demo-Reset-Confirmation'], 'clear-local-demo-events');
  assert.equal(call.headers['Content-Type'], 'application/json');
  assert.deepEqual(call.body, { scope: 'local_event_store' });
  assert.equal(
    env.status.textContent,
    'Activity history cleared (3 local records removed). Nothing in Braintree was changed.'
  );
  assert.equal(env.status.dataset.state, 'success');
  assert.equal(env.checkbox.checked, false);
  assert.equal(env.button.disabled, true);
});

test('a refused reset shows the server message and re-enables the button', async () => {
  const env = harness(() => jsonResponse(400, {
    success: false,
    error: {
      code: 'RESET_CONFIRMATION_REQUIRED',
      message: 'Confirm the local-only reset from the transaction log before continuing.',
    },
  }));
  env.checkbox.checked = true;
  await env.checkbox.dispatch('change');
  await env.button.dispatch('click');
  await tick();

  assert.equal(env.status.textContent, 'Confirm the local-only reset from the transaction log before continuing.');
  assert.doesNotMatch(env.status.textContent, /RESET_CONFIRMATION_REQUIRED/);
  assert.equal(env.status.dataset.state, 'error');
  assert.equal(env.button.disabled, false);
});

test('an unreadable response and a network failure both fail safely', async () => {
  const unreadable = harness(() => jsonResponse(500, null, { readable: false }));
  unreadable.checkbox.checked = true;
  await unreadable.checkbox.dispatch('change');
  await unreadable.button.dispatch('click');
  await tick();
  assert.match(unreadable.status.textContent, /unreadable response/);
  assert.equal(unreadable.button.disabled, false);

  const offline = harness(() => {
    throw new TypeError('network down');
  });
  offline.checkbox.checked = true;
  await offline.checkbox.dispatch('change');
  await offline.button.dispatch('click');
  await tick();
  assert.match(offline.status.textContent, /Nothing in Braintree was changed/);
  assert.equal(offline.button.disabled, false);
});
