const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Preview-only gateway: these tests never call Braintree or PayPal.
const account = { id: 'gbp-sandbox', default: true, currencyIsoCode: 'GBP' };
const gateway = {
  merchantAccount: { all: callback => callback(null, [account]), find: async () => account },
  clientToken: { generate: async () => ({ clientToken: 'test-client-token' }) },
  webhookNotification: { parse: async () => { throw new Error('Invalid signature'); } },
};
const gatewayPath = require.resolve('../config/braintree');
require.cache[gatewayPath] = { id: gatewayPath, filename: gatewayPath, loaded: true, exports: gateway };
process.env.MERCHANT_ACCOUNT_ID = '';
process.env.PAYMENTS_DB_PATH = ':memory:';
const app = require('../app');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

let server;
let base;
before(async () => {
  server = await new Promise(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise(resolve => server.close(resolve)); });

// The 404 page renders inside the main layout, so the header can be tested without a basket or a device.
function renderLayout(locals = {}) {
  return new Promise((resolve, reject) => {
    app.render('404', { title: 'Not Found', ...locals }, (error, html) => (error ? reject(error) : resolve(html)));
  });
}

const CONSOLE_LINKS = [
  ['Routing examples', '/demo/payments'],
  ['Activity', '/demo/log'],
  ['Disputes', '/demo/disputes'],
  ['Reports', '/demo/reports'],
  ['Readiness check', '/demo/preflight'],
  ['Routing rules', '/demo/routes'],
];

function radioChecked(html, value) {
  const input = html.match(new RegExp(`<input type="radio" name="persona" value="${value}"[^>]*>`));
  assert.ok(input, `radio ${value} exists`);
  return /\schecked[\s>]/.test(input[0]);
}

test('the customer switcher offers guest, first-time and returning customers, with guest checked by default', async () => {
  const html = await renderLayout({ consoleAvailable: true });
  for (const value of ['guest', 'first-time', 'returning']) assert.match(html, new RegExp(`name="persona" value="${value}"`));
  assert.equal(radioChecked(html, 'guest'), true);
  assert.equal(radioChecked(html, 'first-time'), false);
  assert.equal(radioChecked(html, 'returning'), false);
  assert.match(html, /<span data-persona-label>Guest<\/span>/);
  assert.match(html, /data-persona-group data-current="guest"/);
  assert.match(html, /Alex Morgan\. Signed in, nothing saved yet\./);
  assert.match(html, /Jordan Lee\. Signed in, with a saved card\./);
});

test('the switcher pill and checked radio follow the persona the server applies', async () => {
  const returning = await renderLayout({ consoleAvailable: true, persona: { mode: 'returning', signedIn: true, name: 'Jordan Lee' } });
  assert.match(returning, /<span data-persona-label>Jordan Lee<\/span>/);
  assert.match(returning, /data-persona-group data-current="returning"/);
  assert.equal(radioChecked(returning, 'returning'), true);
  assert.equal(radioChecked(returning, 'guest'), false);

  const firstTime = await renderLayout({ consoleAvailable: true, persona: { mode: 'first-time', signedIn: true, name: 'Alex Morgan' } });
  assert.match(firstTime, /<span data-persona-label>Alex Morgan<\/span>/);
  assert.equal(radioChecked(firstTime, 'first-time'), true);
  assert.equal(radioChecked(firstTime, 'returning'), false);
});

test('the Merchant console menu lists the six console pages, each opening in a new tab', async () => {
  const html = await renderLayout({ consoleAvailable: true });
  const menu = html.slice(html.indexOf('id="console-menu"'), html.indexOf('</ul>', html.indexOf('id="console-menu"')));
  for (const [label, href] of CONSOLE_LINKS) {
    const link = menu.match(new RegExp(`<a class="nav-tool-link" href="${href}" target="_blank" rel="noopener">${label}`));
    assert.ok(link, `${label} links to ${href} in a new tab`);
  }
  assert.equal((menu.match(/<a /g) || []).length, CONSOLE_LINKS.length);
  assert.equal((html.match(/target="_blank" rel="noopener"/g) || []).length, CONSOLE_LINKS.length);
  assert.match(html, /\(opens in a new tab\)/);
});

test('the Merchant console button is not rendered when the console is unreachable for this viewer', async () => {
  const html = await renderLayout({ consoleAvailable: false });
  assert.doesNotMatch(html, /Merchant console/);
  assert.doesNotMatch(html, /id="console-menu"/);
  assert.doesNotMatch(html, /\/demo\/payments/);
  // The customer switcher is local-only too: the server refuses remote switches, so remote viewers never see it.
  assert.doesNotMatch(html, /data-persona-group/);
  assert.doesNotMatch(html, /name="persona"/);
});

test('a local request to the storefront sees the Merchant console button', async () => {
  const html = await (await fetch(`${base}/no-such-page`)).text();
  assert.match(html, /id="console-menu"/);
  assert.match(html, /href="\/demo\/log" target="_blank" rel="noopener"/);
});

test('each header disclosure points at its menu, and the ids are unique', async () => {
  const html = await renderLayout({ consoleAvailable: true });
  for (const id of ['persona-menu', 'console-menu']) {
    assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `${id} is unique`);
    assert.match(html, new RegExp(`aria-controls="${id}"`));
  }
  const menus = html.match(/<div class="nav-tool-menu" id="[^"]+" data-tool-menu hidden>/g);
  assert.equal(menus.length, 2, 'both menus start hidden');
  const toggles = html.match(/data-tool-toggle aria-expanded="false"/g);
  assert.equal(toggles.length, 2, 'both toggles start collapsed');
  const ids = html.match(/\sid="([^"]+)"/g).map(match => match.slice(5, -1));
  assert.equal(new Set(ids).size, ids.length, 'no duplicate ids on the page');
});

test('the switcher and console sit inside the nav links, so the hamburger menu carries them on narrow screens', async () => {
  const html = await renderLayout({ consoleAvailable: true });
  const navLinks = html.slice(html.indexOf('<ul class="nav-links">'), html.indexOf('</ul>', html.indexOf('<ul class="nav-links">')));
  assert.match(navLinks, /data-persona-group/);
  assert.match(navLinks, /id="console-menu"/);
  assert.match(html, /<button class="nav-hamburger" aria-label="Menu" aria-expanded="false">/);
});

test('the layout keeps the Checkout pill and basket, and the drawer markup is the simple one', async () => {
  const html = await renderLayout();
  assert.match(html, /<a href="\/checkout" class="btn btn-outline">Checkout<\/a>/);
  assert.match(html, /<a href="\/cart" class="nav-cart" aria-label="Basket">/);
  assert.doesNotMatch(html, /narration-stage/);
  assert.match(html, /<ol class="narration-steps" id="narration-steps" aria-live="polite"><\/ol>/);
  assert.match(read('views/layouts/main.hbs'), /<script src="https:\/\/js\.braintreegateway\.com\/web\/3\.148\.0\/js\/local-payment\.min\.js" defer><\/script>/);
});

test('the header stylesheet folds the tools into the hamburger at 1100px and below, and keeps closed menus hidden', () => {
  const css = read('public/css/header-tools.css');
  const media = css.slice(css.indexOf('@media (max-width: 1100px)'));
  assert.ok(media.length > 0, 'narrow rules exist');
  assert.match(media, /\.nav-hamburger \{ display: flex; \}/);
  assert.match(media, /\.nav-links \{ display: none; \}/);
  assert.match(media, /\.nav-links\.is-open \{[\s\S]*position: absolute;[\s\S]*top: 100%;/);
  assert.match(css, /\.nav-tool-menu\[hidden\] \{ display: none; \}/);
  // The layout loads the stylesheet after style.css, so its narrow rules win over the 600px breakpoint.
  const layout = read('views/layouts/main.hbs');
  assert.ok(layout.indexOf('/css/style.css') < layout.indexOf('/css/header-tools.css'));
});

// A small fake DOM for the header script: enough selectors for the disclosures and the switcher.
function fakeNode(name = 'node') {
  const node = {
    name, attributes: {}, dataset: {}, listeners: {}, children: [], classes: new Set(),
    hidden: false, disabled: false, checked: false, value: '', textContent: '',
    setAttribute(key, value) { this.attributes[key] = String(value); },
    getAttribute(key) { return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null; },
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); },
    classList: {
      toggle(cls, force) { if (force === undefined ? !node.classes.has(cls) : force) node.classes.add(cls); else node.classes.delete(cls); },
      contains: cls => node.classes.has(cls),
    },
    contains(target) { return target === node || node.children.some(child => child.contains(target)); },
    focus() { node.focused = true; },
  };
  return node;
}

// Builds the switcher and console disclosures the way main.hbs renders them.
function buildHeader() {
  const persona = fakeNode('persona-group');
  persona.dataset = { current: 'guest', personaGroup: '' };
  const personaToggle = fakeNode('persona-toggle');
  const personaMenu = fakeNode('persona-menu');
  personaMenu.hidden = true;
  const personaStatus = fakeNode('persona-status');
  const inputs = ['guest', 'first-time', 'returning'].map(value => {
    const input = fakeNode('input');
    input.value = value;
    input.checked = value === 'guest';
    return input;
  });
  persona.children = [personaToggle, personaMenu];
  personaMenu.children = [personaStatus, ...inputs];
  const consoleGroup = fakeNode('console-group');
  const consoleToggle = fakeNode('console-toggle');
  const consoleMenu = fakeNode('console-menu');
  consoleMenu.hidden = true;
  consoleGroup.children = [consoleToggle, consoleMenu];
  for (const toggle of [personaToggle, consoleToggle]) toggle.setAttribute('aria-expanded', 'false');
  const groups = [persona, consoleGroup];
  const lookup = {
    '[data-tool-group]': groups,
    '[data-persona-group]': persona,
  };
  const groupQueries = {
    persona: { '[data-tool-toggle]': personaToggle, '[data-tool-menu]': personaMenu, '[data-persona-status]': personaStatus },
    console: { '[data-tool-toggle]': consoleToggle, '[data-tool-menu]': consoleMenu },
  };
  const scoped = (group, selector) => {
    if (group === persona) {
      if (selector === 'input[name="persona"]') return inputs;
      return groupQueries.persona[selector] || null;
    }
    return groupQueries.console[selector] || null;
  };
  persona.querySelector = selector => scoped(persona, selector);
  persona.querySelectorAll = selector => (selector === 'input[name="persona"]' ? inputs : []);
  consoleGroup.querySelector = selector => scoped(consoleGroup, selector);
  consoleGroup.querySelectorAll = () => [];
  return { groups, persona, personaToggle, personaMenu, personaStatus, inputs, consoleGroup, consoleToggle, consoleMenu, lookup };
}

async function runHeaderScript({ responses = [], header = buildHeader() } = {}) {
  const documentListeners = {};
  const requests = [];
  let reloads = 0;
  const focusless = fakeNode('outside');
  const document = {
    querySelectorAll: selector => (selector === '[data-tool-group]' ? header.groups : (selector === 'input[name="persona"]' ? header.inputs : [])),
    querySelector: selector => header.lookup[selector] || null,
    addEventListener(type, handler) { (documentListeners[type] ||= []).push(handler); },
  };
  const context = {
    console, Promise, JSON, Error, String, Number, Array, Object, Set, Map,
    setTimeout, clearTimeout, document,
    window: { location: { reload: () => { reloads += 1; } } },
    fetch: async (url, options) => {
      requests.push({ url, method: options.method, body: JSON.parse(options.body) });
      const next = responses.shift() || { ok: true, json: async () => ({}) };
      return next;
    },
  };
  context.window.document = document;
  vm.createContext(context);
  vm.runInContext(read('public/scripts/header-tools.js'), context);
  const flush = async () => { for (let tick = 0; tick < 10; tick += 1) await new Promise(resolve => setImmediate(resolve)); };
  const clickOn = (node) => (documentListeners.click || []).forEach(handler => handler({ target: node }));
  const pressKey = key => (documentListeners.keydown || []).forEach(handler => handler({ key }));
  const tap = node => node.listeners.click.forEach(handler => handler({ currentTarget: node, target: node }));
  return { header, requests, reloads: () => reloads, clickOn, pressKey, tap, flush, focusless };
}

test('a header disclosure opens on its button, closes on a second press, and closes the other one', async () => {
  const run = await runHeaderScript();
  const { header, tap } = run;
  tap(header.personaToggle);
  assert.equal(header.personaToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(header.personaMenu.hidden, false);
  tap(header.consoleToggle);
  assert.equal(header.personaToggle.getAttribute('aria-expanded'), 'false', 'opening the console closes the switcher');
  assert.equal(header.personaMenu.hidden, true);
  assert.equal(header.consoleToggle.getAttribute('aria-expanded'), 'true');
  tap(header.consoleToggle);
  assert.equal(header.consoleToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(header.consoleMenu.hidden, true);
});

test('a click outside the tools closes an open menu, and Escape closes it and returns focus to its button', async () => {
  const run = await runHeaderScript();
  const { header, tap, clickOn, pressKey, focusless } = run;
  tap(header.consoleToggle);
  clickOn(focusless);
  assert.equal(header.consoleToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(header.consoleMenu.hidden, true);
  tap(header.personaToggle);
  pressKey('Enter');
  assert.equal(header.personaToggle.getAttribute('aria-expanded'), 'true', 'other keys leave the menu open');
  pressKey('Escape');
  assert.equal(header.personaToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(header.personaMenu.hidden, true);
  assert.equal(header.personaToggle.focused, true);
});

test('choosing a customer posts the mode, shows a busy state, and reloads on success', async () => {
  const run = await runHeaderScript({ responses: [{ ok: true, json: async () => ({ mode: 'returning' }) }] });
  const { header, requests, reloads, flush } = run;
  const returning = header.inputs[2];
  returning.checked = true;
  returning.listeners.change.forEach(handler => handler({}));
  assert.equal(header.personaToggle.getAttribute('aria-busy'), 'true');
  assert.ok(header.inputs.every(input => input.disabled), 'radios are disabled while switching');
  assert.equal(header.personaStatus.textContent, 'Switching customer…');
  await flush();
  assert.deepEqual(requests, [{ url: '/api/storefront/persona', method: 'POST', body: { mode: 'returning' } }]);
  assert.equal(reloads(), 1);
  assert.equal(header.personaStatus.textContent, 'Switched. Reloading…');
});

test('choosing the customer already in place does nothing', async () => {
  const run = await runHeaderScript();
  const { header, requests, flush } = run;
  header.inputs[0].checked = true;
  header.inputs[0].listeners.change.forEach(handler => handler({}));
  await flush();
  assert.equal(requests.length, 0);
});

test('a failed switch puts the previous customer back, shows the server message, and leaves the page as it was', async () => {
  const run = await runHeaderScript({ responses: [{ ok: false, json: async () => ({ error: { message: 'Sandbox customer could not be created.' } }) }] });
  const { header, reloads, flush } = run;
  header.inputs[1].checked = true;
  header.inputs[1].listeners.change.forEach(handler => handler({}));
  await flush();
  assert.equal(reloads(), 0);
  assert.equal(header.inputs[0].checked, true, 'guest is checked again');
  assert.equal(header.inputs[1].checked, false);
  assert.ok(header.inputs.every(input => !input.disabled), 'radios are usable again');
  assert.equal(header.personaToggle.getAttribute('aria-busy'), 'false');
  assert.equal(header.personaStatus.textContent, 'Sandbox customer could not be created.');
  assert.equal(header.personaStatus.classList.contains('is-error'), true);
});

test('a failed switch with no readable message falls back to a plain error', async () => {
  const run = await runHeaderScript({ responses: [{ ok: false, json: async () => { throw new Error('not json'); } }] });
  const { header, flush } = run;
  header.inputs[2].checked = true;
  header.inputs[2].listeners.change.forEach(handler => handler({}));
  await flush();
  assert.equal(header.personaStatus.textContent, 'Could not switch customer. Please try again.');
});
