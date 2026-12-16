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

// The console menu, in the order the presenter walks it: four console pages, then the Presenter group.
const CONSOLE_LINKS = [
  ['Run a payment', '/demo/payments'],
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

test('the Merchant console menu is one flat list: four console pages, a Presenter label, then two presenter tools, each opening the console tab', async () => {
  const html = await renderLayout({ consoleAvailable: true });
  const menu = html.slice(html.indexOf('id="console-menu"'), html.indexOf('</ul>', html.indexOf('id="console-menu"')));
  for (const [label, href] of CONSOLE_LINKS) {
    const link = menu.match(new RegExp(`<a class="nav-tool-link" href="${href}" target="merchant-console">${label}<span class="nav-tool-sr"> \\(opens in the console tab\\)</span>`));
    assert.ok(link, `${label} links to ${href} in the console tab`);
  }
  assert.equal((menu.match(/<a /g) || []).length, CONSOLE_LINKS.length);
  assert.equal((html.match(/target="merchant-console"/g) || []).length, CONSOLE_LINKS.length);
  assert.equal((html.match(/\(opens in the console tab\)/g) || []).length, CONSOLE_LINKS.length);
  assert.doesNotMatch(html, /target="_blank"/, 'no link opens a new tab for each click');
  assert.doesNotMatch(html, /noopener/, 'no rel, so the named tab can be found again');
  assert.doesNotMatch(html, /Routing examples/);
  assert.doesNotMatch(html, /\(opens in a new tab\)/);
  const positions = CONSOLE_LINKS.map(([label]) => menu.indexOf(`>${label}<span`));
  assert.ok(positions.every(position => position > 0), 'every label is in the menu');
  assert.ok(positions.every((position, index) => index === 0 || position > positions[index - 1]), 'labels appear in the contract order');
  const heading = menu.indexOf('<li class="nav-tool-heading">Presenter</li>');
  assert.ok(heading > menu.indexOf('>Reports<span'), 'Presenter comes after Reports');
  assert.ok(heading < menu.indexOf('>Readiness check<span'), 'and before Readiness check');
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
  assert.match(html, /href="\/demo\/log" target="merchant-console"/);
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

test('the console menu and the switcher sit inside the nav links, so the hamburger menu carries them on narrow screens', async () => {
  const html = await renderLayout({ consoleAvailable: true });
  const start = html.indexOf('<ul class="nav-links" id="site-nav">');
  assert.ok(start > 0, 'the navigation list has its id');
  const navLinks = html.slice(start, html.indexOf('<div class="nav-actions">'));
  assert.match(navLinks, /id="console-menu"/);
  assert.match(navLinks, /data-persona-group/);
  assert.ok(navLinks.indexOf('id="console-menu"') < navLinks.indexOf('data-persona-group'), 'the console menu sits before the switcher, next to the basket');
  assert.match(html, /<button class="nav-hamburger" aria-label="Menu" aria-expanded="false" aria-controls="site-nav">/);
});

test('the hamburger comes before the list it controls, and a skip link opens the main content', async () => {
  const html = await renderLayout({ consoleAvailable: true });
  const skip = html.indexOf('<a href="#main" class="skip-link">Skip to content</a>');
  assert.ok(skip > 0 && skip < html.indexOf('<nav class="nav">'), 'the skip link is the first thing in the body');
  assert.equal((html.match(/<main/g) || []).length, 1, 'one main landmark');
  assert.match(html, /<main id="main">/);
  const hamburger = html.indexOf('<button class="nav-hamburger"');
  assert.ok(hamburger > 0 && hamburger < html.indexOf('<ul class="nav-links" id="site-nav">'), 'the button comes first in the DOM');
});

test('the header keeps one basket pill, with no Checkout pill and no checkout link', async () => {
  const html = await renderLayout();
  assert.doesNotMatch(html, /href="\/checkout"/);
  assert.doesNotMatch(html, />Checkout</);
  assert.match(html, /<a href="\/cart" class="btn btn-outline nav-cart">🛒 <span class="nav-cart-label">Basket<\/span>/);
  assert.equal((html.match(/class="[^"]*nav-cart[" ]/g) || []).length, 1, 'one basket pill');
  assert.doesNotMatch(html, /nav-cart-count/, 'no count with an empty basket');
  const filled = await renderLayout({ cartCount: 2 });
  assert.match(filled, /<span class="nav-cart-label">Basket<\/span> <span class="nav-cart-count">2<\/span><\/a>/);
});

test('the layout keeps the drawer markup simple, and loads the Braintree scripts', async () => {
  const html = await renderLayout();
  assert.doesNotMatch(html, /narration-stage/);
  assert.match(html, /<ol class="narration-steps" id="narration-steps" aria-live="polite"><\/ol>/);
  assert.match(read('views/layouts/main.hbs'), /<script src="https:\/\/js\.braintreegateway\.com\/web\/3\.148\.0\/js\/local-payment\.min\.js" defer><\/script>/);
});

test('the header stylesheet folds the tools into the hamburger at 959px and below, and keeps closed menus hidden', () => {
  const css = read('public/css/header-tools.css');
  const media = css.slice(css.indexOf('@media (max-width: 959px)'));
  assert.ok(css.includes('@media (max-width: 959px)'), 'the breakpoint is 959px');
  assert.doesNotMatch(css, /max-width: 1100px/);
  assert.ok(media.length > 0, 'narrow rules exist');
  assert.match(media, /\.nav-hamburger \{ display: flex;/);
  assert.match(media, /\.nav-links \{ display: none; \}/);
  assert.match(media, /\.nav-links\.is-open \{[\s\S]*position: absolute;[\s\S]*top: 100%;/);
  assert.match(css, /\.nav-tool-menu\[hidden\] \{ display: none; \}/);
  // The layout loads the stylesheet after style.css, so its narrow rules win over the older breakpoints.
  const layout = read('views/layouts/main.hbs');
  assert.ok(layout.indexOf('/css/style.css') < layout.indexOf('/css/header-tools.css'));
});

test('the basket keeps its word on screen above 767px, and only its icon and count show below', () => {
  const css = read('public/css/header-tools.css');
  const narrow = css.slice(css.indexOf('@media (max-width: 767px)'));
  assert.match(narrow, /\.nav-cart-label \{[^}]*clip: rect\(0 0 0 0\);/, 'the label is visually hidden, so screen readers still hear Basket');
  assert.doesNotMatch(css.slice(0, css.indexOf('@media (max-width: 767px)')), /\.nav-cart-label \{[^}]*clip/);
});

test('the Presenter label in the console menu is plain text, not a link', () => {
  const css = read('public/css/header-tools.css');
  assert.match(css, /\.nav-tool-heading \{/);
  const layout = read('views/layouts/main.hbs');
  assert.doesNotMatch(layout, /<a[^>]*>Presenter</);
});

test('the current shop section is underlined on Devices and Plans, and the 404 page is titled as such', async () => {
  const devices = await (await fetch(`${base}/devices`)).text();
  assert.match(devices, /<a href="\/devices" aria-current="page">Devices<\/a>/);
  assert.doesNotMatch(devices, /<a href="\/plans" aria-current="page">/);
  const plans = await (await fetch(`${base}/plans`)).text();
  assert.match(plans, /<a href="\/plans" aria-current="page">Plans<\/a>/);
  const detail = await (await fetch(`${base}/devices/iphone-16-pro`)).text();
  assert.match(detail, /<a href="\/devices" aria-current="page">Devices<\/a>/);
  const home = await (await fetch(`${base}/`)).text();
  assert.doesNotMatch(home, /aria-current="page">(Devices|Plans)</);
  const missing = await fetch(`${base}/no-such-page`);
  const missingHtml = await missing.text();
  assert.equal(missing.status, 404);
  assert.match(missingHtml, /<title>Page not found \| Merchant &amp; Co\.<\/title>/);
  assert.match(missingHtml, /<body[^>]* data-not-found>/);
  assert.doesNotMatch(devices, /data-not-found/, 'only the 404 marks the body');
});

test('the drawer opens on the left on the device page and the basket, and on the right elsewhere', async () => {
  const drawerSide = async pathname => {
    const html = await (await fetch(`${base}${pathname}`)).text();
    const aside = html.match(/<aside class="narration-drawer"[^>]*>/);
    assert.ok(aside, `${pathname} renders the drawer`);
    assert.match(aside[0], /data-drawer-side="[^"]*" hidden>/, 'data-drawer-side sits before hidden');
    return aside[0].match(/data-drawer-side="([^"]*)"/)[1];
  };
  assert.equal(await drawerSide('/devices/iphone-16-pro'), 'left');
  assert.equal(await drawerSide('/cart'), 'left');
  assert.equal(await drawerSide('/devices'), 'right');
  assert.equal(await drawerSide('/plans'), 'right');
  assert.equal(await drawerSide('/no-such-page'), 'right');
});

// A small fake DOM for the header script: enough selectors for the disclosures, the switcher, the nav and the openers.
function fakeNode(name = 'node') {
  const node = {
    name, attributes: {}, dataset: {}, listeners: {}, children: [], classes: new Set(), selectors: [],
    hidden: false, disabled: false, checked: false, value: '', textContent: '',
    setAttribute(key, value) { this.attributes[key] = String(value); },
    getAttribute(key) { return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null; },
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); },
    classList: {
      add(cls) { node.classes.add(cls); },
      toggle(cls, force) { if (force === undefined ? !node.classes.has(cls) : force) node.classes.add(cls); else node.classes.delete(cls); },
      contains: cls => node.classes.has(cls),
    },
    contains(target) { return target === node || node.children.some(child => child.contains(target)); },
    closest(selector) { return node.selectors.includes(selector) ? node : null; },
    focus() { node.focused = true; },
  };
  return node;
}

// Builds the switcher, the console disclosure and the narrow navigation the way main.hbs renders them.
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
  // The narrow header: the hamburger shows below 960px, and the list it controls starts collapsed.
  const hamburger = fakeNode('hamburger');
  hamburger.computedDisplay = 'flex';
  hamburger.setAttribute('aria-expanded', 'false');
  const navLinks = fakeNode('nav-links');
  const lookup = {
    '[data-tool-group]': groups,
    '[data-persona-group]': persona,
    '.nav-hamburger': hamburger,
    '.nav-links': navLinks,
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
  return { groups, persona, personaToggle, personaMenu, personaStatus, inputs, consoleGroup, consoleToggle, consoleMenu, hamburger, navLinks, lookup };
}

// Runs the header script in a fake browser. Options set the page path, the 404 marker, the storage and the openers.
async function runHeaderScript({
  responses = [], header = buildHeader(), pathname = '/devices/iphone-16-pro', search = '',
  notFound = false, storage = 'working', openers = [],
} = {}) {
  const documentListeners = {};
  const requests = [];
  const stored = {};
  let reloads = 0;
  const focusless = fakeNode('outside');
  const localStorage = {
    setItem(key, value) {
      if (storage === 'blocked') throw new Error('storage is blocked');
      stored[key] = String(value);
    },
  };
  const document = {
    body: { hasAttribute: name => notFound && name === 'data-not-found' },
    querySelectorAll: selector => {
      if (selector === '[data-tool-group]') return header.groups;
      if (selector === 'input[name="persona"]') return header.inputs;
      if (selector === '[data-open-persona-menu]') return openers;
      return [];
    },
    querySelector: selector => header.lookup[selector] || null,
    addEventListener(type, handler) { (documentListeners[type] ||= []).push(handler); },
  };
  const context = {
    console, Promise, JSON, Error, String, Number, Array, Object, Set, Map,
    setTimeout, clearTimeout, document,
    fetch: async (url, options) => {
      requests.push({ url, method: options.method, body: JSON.parse(options.body) });
      const next = responses.shift() || { ok: true, json: async () => ({}) };
      return next;
    },
  };
  context.window = {
    name: '',
    document,
    location: { reload: () => { reloads += 1; }, pathname, search },
    localStorage,
    getComputedStyle: node => ({ display: node.computedDisplay || 'block' }),
  };
  vm.createContext(context);
  vm.runInContext(read('public/scripts/header-tools.js'), context);
  const flush = async () => { for (let tick = 0; tick < 10; tick += 1) await new Promise(resolve => setImmediate(resolve)); };
  const clickOn = (node) => (documentListeners.click || []).forEach(handler => handler({ target: node }));
  const pressKey = key => (documentListeners.keydown || []).forEach(handler => handler({ key }));
  const tap = node => node.listeners.click.forEach(handler => handler({ currentTarget: node, target: node }));
  return { header, requests, reloads: () => reloads, clickOn, pressKey, tap, flush, focusless, win: context.window, stored };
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

test('the storefront names its tab and records the page, so the console can return to it', async () => {
  const run = await runHeaderScript({ pathname: '/devices/iphone-16-pro', search: '?colour=blue' });
  assert.equal(run.win.name, 'merchant-storefront');
  assert.equal(run.stored['merchantCo.storefrontPath'], '/devices/iphone-16-pro?colour=blue');
});

test('the 404 page names the tab but is never recorded as the place to return to', async () => {
  const run = await runHeaderScript({ notFound: true, pathname: '/no-such-page' });
  assert.equal(run.win.name, 'merchant-storefront');
  assert.equal(run.stored['merchantCo.storefrontPath'], undefined);
});

test('a blocked store does not stop the header from working', async () => {
  const run = await runHeaderScript({ storage: 'blocked' });
  assert.equal(run.win.name, 'merchant-storefront');
  run.tap(run.header.personaToggle);
  assert.equal(run.header.personaToggle.getAttribute('aria-expanded'), 'true');
});

test('remote viewers have no tool groups, but still name the tab and record the page', async () => {
  const header = { ...buildHeader(), groups: [] };
  const run = await runHeaderScript({ header, pathname: '/plans' });
  assert.equal(run.win.name, 'merchant-storefront');
  assert.equal(run.stored['merchantCo.storefrontPath'], '/plans');
  assert.equal(run.requests.length, 0);
});

test('a Choose a customer button opens the switcher, opening the collapsed menu first and moving focus into it', async () => {
  const opener = fakeNode('opener');
  opener.selectors = ['[data-open-persona-menu]'];
  const run = await runHeaderScript({ openers: [opener] });
  const { header, tap, clickOn } = run;
  tap(opener);
  assert.equal(header.hamburger.getAttribute('aria-expanded'), 'true', 'the narrow menu opens');
  assert.equal(header.navLinks.classes.has('is-open'), true);
  assert.equal(header.personaToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(header.personaMenu.hidden, false);
  assert.equal(header.inputs[0].focused, true, 'focus moves to the checked customer');
  clickOn(opener);
  assert.equal(header.personaMenu.hidden, false, 'the outside-click rule does not close the switcher the button just opened');
});

test('on wide screens the opener opens the switcher and leaves the hamburger alone', async () => {
  const opener = fakeNode('opener');
  opener.selectors = ['[data-open-persona-menu]'];
  const header = buildHeader();
  header.hamburger.computedDisplay = 'none';
  const run = await runHeaderScript({ header, openers: [opener] });
  run.tap(opener);
  assert.equal(header.hamburger.getAttribute('aria-expanded'), 'false');
  assert.equal(header.navLinks.classes.has('is-open'), false);
  assert.equal(header.personaMenu.hidden, false);
});

test('from 960px the logo and the first link are 24px apart, and the right-hand tools sit 8px apart', () => {
  const css = read('public/css/header-tools.css');
  const wide = css.match(/@media \(min-width: 960px\) \{([\s\S]*?)\n\}/);
  assert.ok(wide, 'a block for 960px and wider exists');
  assert.match(wide[1], /\.nav-links \{ margin-left: 24px; \}/, 'the logo and Devices are 24px apart');
  assert.match(wide[1], /\.nav-links > \.nav-tool-item \+ \.nav-tool-item \{ margin-left: -12px; \}/, 'the tools step in 12px from the 20px link gap, so they sit 8px apart');
  assert.match(css, /\.nav-links \{ flex: 1; justify-content: flex-start; gap: 20px; \}/, 'the links keep a 20px gap');
  assert.match(wide[1], /\.nav-actions \{ margin-left: 8px; \}/, 'the basket sits 8px after the customer pill');
  const narrow = css.slice(css.indexOf('@media (max-width: 959px)'), css.indexOf('@media (min-width: 960px)'));
  assert.ok(narrow.length > 0, 'the narrow block is found');
  assert.doesNotMatch(narrow, /margin-left: (24px|8px|-12px)/, 'the hamburger layout below 960px takes none of these margins');
});

test('an open header menu draws above the What\'s happening drawer, and the drawer stays above the page and below the skip link', () => {
  const style = read('public/css/style.css');
  const narration = read('public/css/narration.css');
  const headerCss = read('public/css/header-tools.css');
  const navZ = Number(style.match(/\.nav \{[^}]*z-index: (\d+);/)[1]);
  const drawerZ = Number(narration.match(/\.narration-drawer \{[^}]*z-index: (\d+);/)[1]);
  const skipZ = Number(headerCss.match(/\.skip-link \{[^}]*z-index: (\d+);/)[1]);
  assert.ok(navZ > drawerZ, 'the nav, and so its open menus, sit above the drawer');
  assert.ok(drawerZ > 0, 'the drawer sits above the page content');
  assert.ok(skipZ > navZ, 'the skip link stays on top of everything');
  assert.match(narration, /\.narration-drawer \{[\s\S]*?top: 84px;/, 'the drawer starts just below the 69px nav, so its own header is never under it');
  assert.equal(narration.match(/\.narration-drawer \{[^}]*top: \d+px;/g).length, 1, 'one top offset, in every state');
});

test('the header holds one What\'s happening button, with or without the console, first among the tools', async () => {
  for (const consoleAvailable of [true, false]) {
    const html = await renderLayout({ consoleAvailable });
    const toggles = html.match(/<button [^>]*data-narration-toggle[^>]*>/g) || [];
    assert.equal(toggles.length, 1, `exactly one [data-narration-toggle] (console ${consoleAvailable})`);
    assert.equal(
      toggles[0],
      '<button type="button" class="btn btn-outline nav-tool-toggle" data-narration-toggle aria-controls="narration-drawer" aria-expanded="false">',
      `the button is a pill disclosure (console ${consoleAvailable})`,
    );
    assert.match(html, /<li class="nav-tool-item nav-tool-item--start">\s*<button type="button" class="btn btn-outline nav-tool-toggle" data-narration-toggle[^>]*>What's happening<\/button>\s*<\/li>/);
    const list = html.indexOf('<ul class="nav-links" id="site-nav">');
    const toggleAt = html.indexOf('data-narration-toggle');
    assert.ok(list > 0 && toggleAt > list, 'the button sits in the header list, after the shop links');
    assert.ok(toggleAt < html.indexOf('<div class="nav-actions">'), 'and before the basket');
    if (consoleAvailable) {
      assert.ok(toggleAt < html.indexOf('id="console-menu"'), 'and before the Merchant console menu');
      assert.equal((html.match(/nav-tool-item--start/g) || []).length, 1, 'only the first tool carries the push-right modifier');
    }
  }
});

test('from 960px the wordmark stays on screen, and only the header logo steps down, so the footer keeps its size', () => {
  const css = read('public/css/header-tools.css');
  assert.doesNotMatch(css, /\.nav-logo span \{/, 'no rule hides the wordmark');
  assert.doesNotMatch(css, /(?<!nav\.nav )\.nav-logo \{/, 'every logo rule is scoped to the header nav, not the footer logo');
  assert.match(css, /@media \(min-width: 960px\) and \(max-width: 1115px\) \{\s*nav\.nav \.nav-logo \{ font-size: 1\.2rem; \}/);
  const narrowBand = css.match(/@media \(min-width: 960px\) and \(max-width: 1023px\) \{([\s\S]*?)\n\}/);
  assert.ok(narrowBand, 'the 960px to 1023px band exists');
  assert.match(narrowBand[1], /nav\.nav \.nav-logo \{ font-size: 1\.1rem; \}/, 'the logo steps down once more in the narrowest desktop band');
  assert.match(narrowBand[1], /\.nav-links \{ gap: 14px; margin-left: 16px; \}/, 'the links sit closer together in that band');
});

test('the storefront layout renders no presenter bar and loads none of its assets', async () => {
  const html = await renderLayout({ consoleAvailable: true });
  assert.doesNotMatch(html, /presenter-bar|presenter-reveal|presenter-toggle|presenter-narration-toggle|presenter-dot/);
  assert.doesNotMatch(html, /Show presenter bar|Hide bar|Show bar/);
  assert.doesNotMatch(html, /Braintree Sandbox/, 'the Sandbox badge is gone from the storefront');
  assert.doesNotMatch(html, /presenting computer/, 'the remote note went with the bar');
  assert.doesNotMatch(html, /presenter-bar-hidden/);
  assert.doesNotMatch(html, /\/scripts\/console\/|\/css\/console\//, 'no console script or stylesheet is linked');
  assert.doesNotMatch(html, /aside class="presenter/);
  for (const file of [
    'routing-demo/views/partials/console/presenter-bar.hbs',
    'routing-demo/public/scripts/console/presenter-bar.js',
    'routing-demo/public/css/console/presenter.css',
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, file)), false, `${file} is deleted`);
  }
  // The header keeps its own nav, skip link and main landmark, with nothing above them.
  assert.match(html, /^[\s\S]*?<a href="#main" class="skip-link">Skip to content<\/a>\s*<nav class="nav">/, 'the skip link and the nav open the page');
});
