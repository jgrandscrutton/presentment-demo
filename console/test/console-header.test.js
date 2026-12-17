'use strict';

// The console header: the Menu and Presenter menu at each width, Escape and outside
// clicks, and the way back to the storefront.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CONSOLE_PAGES } = require('../pages');
const { loadCommonScript } = require('./support/console-page-stubs');

const ROOT = path.join(__dirname, '..');

test('the header collapses into the Menu below one width, the same width the disclosure script uses', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  const script = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'console', 'common.js'), 'utf8');
  assert.match(css, /@media \(max-width: 1115px\) \{/, 'the Menu disclosure applies up to 1115px');
  assert.match(css, /@media \(min-width: 1116px\) \{\s*\.console-menu > summary \{\s*display: none/, 'the inline row starts at 1116px');
  assert.match(script, /matchMedia\(WIDE_QUERY\)/);
  assert.match(script, /WIDE_QUERY = '\(min-width: 1116px\)'/, 'common.js opens the Menu at the same width as the CSS');
});

test('the phone header keeps the brand and Presenter names for assistive tech when visually hidden', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  assert.match(header, /<span class="brand-name">Merchant &amp; Co\.<\/span>/);
  assert.match(header, /<span class="presenter-menu-label">Presenter<\/span>/);
  assert.match(css, /@media \(max-width: 519px\) \{[\s\S]*?\.brand-name \{[^}]*position: absolute/);
  assert.match(css, /@media \(max-width: 479px\) \{[\s\S]*?\.presenter-menu-label \{[^}]*position: absolute/);
});

test('the navigation has the agreed sections and no in-console link to the old runner path', () => {
  // The labels and paths live in the page registry; the rendered header is checked in page-registry.test.js.
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  const labels = CONSOLE_PAGES.map((page) => page.label);
  for (const label of ['Activity', 'Disputes', 'Reports', 'Run a payment', 'Readiness check', 'Routing rules']) {
    assert.ok(labels.includes(label), label);
  }
  const mainLabels = CONSOLE_PAGES.filter((page) => page.group === 'main').map((page) => page.label);
  assert.deepEqual(mainLabels, ['Run a payment', 'Activity', 'Disputes', 'Reports'], 'Run a payment, Activity, Disputes, Reports');
  assert.match(header, /\{\{#each consoleNav\.main\}\}/, 'the Menu lists the main pages from the registry');
  assert.ok(CONSOLE_PAGES.some((page) => page.path === '/demo/payments'));
  assert.doesNotMatch(JSON.stringify(CONSOLE_PAGES), /#runner|Routing examples|Start here/, 'the Start here hub and the runner hash are retired');
  assert.match(header, /<a class="brand" href="\/demo\/log">/, 'the logo opens Activity');
  assert.doesNotMatch(header, /Routing examples|href="\/demo#runner"|Start here/, 'the header template links to no retired section');
});

// A minimal DOM for the header disclosures: the primary Menu (a details
// element that is open on wide screens), the Presenter menu, and a control
// outside both. It records listeners so the tests can fire them directly.
function consoleChromeHarness({ wide }) {
  const listeners = {};
  const changeListeners = [];
  const state = { focused: null };
  const element = (classes, children = []) => {
    const node = {
      attrs: {},
      children,
      summary: null,
      classList: { contains: (name) => classes.includes(name) },
      hasAttribute: (name) => Object.hasOwn(node.attrs, name),
      setAttribute: (name, value) => { node.attrs[name] = String(value); },
      getAttribute: (name) => (Object.hasOwn(node.attrs, name) ? node.attrs[name] : null),
      removeAttribute: (name) => { delete node.attrs[name]; },
      contains: (other) => other === node || children.some((child) => child.contains(other)),
      querySelector: (selector) => (selector === 'summary' ? node.summary : null),
      focus: () => { state.focused = node; },
    };
    return node;
  };

  const consoleSummary = element([]);
  const consoleMenu = element(['console-menu'], [consoleSummary]);
  consoleMenu.summary = consoleSummary;
  consoleMenu.setAttribute('open', '');

  const presenterSummary = element([]);
  const presenterLink = element([]);
  const presenterPanel = element(['presenter-menu-panel'], [presenterLink]);
  const presenterMenu = element(['presenter-menu'], [presenterSummary, presenterPanel]);
  presenterMenu.summary = presenterSummary;

  const outside = element([]);

  const doc = {
    documentElement: {
      setAttribute() {},
      getAttribute: () => null,
      classList: { add() {}, remove() {}, contains: () => false },
    },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    querySelector: (selector) => (selector === '.console-menu' ? consoleMenu : null),
    querySelectorAll: (selector) => {
      if (selector === '.presenter-menu[open], .console-menu[open]') {
        return [consoleMenu, presenterMenu].filter((node) => node.hasAttribute('open'));
      }
      return [];
    },
  };

  const query = {
    matches: wide,
    addEventListener(type, fn) { if (type === 'change') changeListeners.push(fn); },
  };
  loadCommonScript({ document: doc, matchMedia: () => query });
  for (const fn of listeners.DOMContentLoaded || []) fn();

  return {
    consoleMenu,
    consoleSummary,
    presenterMenu,
    presenterLink,
    outside,
    state,
    query,
    fire(type, event) {
      for (const fn of listeners[type] || []) fn(event);
    },
    changeWidth(matches) {
      query.matches = matches;
      for (const fn of changeListeners) fn();
    },
  };
}

test('the header Menu closes on Escape below 1116px and returns focus to its summary', () => {
  const h = consoleChromeHarness({ wide: false });
  assert.equal(h.consoleMenu.hasAttribute('open'), false, 'the narrow Menu starts closed');

  h.consoleMenu.setAttribute('open', '');
  h.fire('keydown', { key: 'Escape' });
  assert.equal(h.consoleMenu.hasAttribute('open'), false);
  assert.equal(h.state.focused, h.consoleSummary, 'focus goes back to the Menu summary');
});

test('the Presenter menu closes on Escape at any width and returns focus to its summary', () => {
  for (const wide of [false, true]) {
    const h = consoleChromeHarness({ wide });
    h.presenterMenu.setAttribute('open', '');
    h.fire('keydown', { key: 'Escape' });
    assert.equal(h.presenterMenu.hasAttribute('open'), false, `Presenter closes (wide: ${wide})`);
    assert.equal(h.state.focused, h.presenterMenu.summary);
  }
});

test('a click outside closes the narrow Menu, and a click inside the Presenter panel keeps it open', () => {
  const h = consoleChromeHarness({ wide: false });
  h.consoleMenu.setAttribute('open', '');
  h.presenterMenu.setAttribute('open', '');

  h.fire('click', { target: h.presenterLink });
  assert.equal(h.presenterMenu.hasAttribute('open'), true, 'a click inside the Presenter panel keeps it open');
  assert.equal(h.consoleMenu.hasAttribute('open'), false, 'any other click closes the narrow Menu');

  h.fire('click', { target: h.outside });
  assert.equal(h.presenterMenu.hasAttribute('open'), false, 'an outside click closes the Presenter menu');
});

test('the wide header keeps the Menu open on outside clicks and Escape', () => {
  const h = consoleChromeHarness({ wide: true });
  assert.equal(h.consoleMenu.hasAttribute('open'), true, 'the wide Menu starts open');

  h.fire('click', { target: h.outside });
  h.fire('keydown', { key: 'Escape' });
  assert.equal(h.consoleMenu.hasAttribute('open'), true, 'the inline row never closes on its own');
  assert.equal(h.state.focused, null, 'Escape does not move focus off the inline row');
});

test('crossing the 1116px breakpoint closes the Menu when narrow and opens it when wide', () => {
  const h = consoleChromeHarness({ wide: true });
  h.changeWidth(false);
  assert.equal(h.consoleMenu.hasAttribute('open'), false, 'narrow closes the Menu');

  h.changeWidth(true);
  assert.equal(h.consoleMenu.hasAttribute('open'), true, 'wide opens the Menu');
});

test('the Presenter menu list has no bullets, and the open Menu marker sits inside the link padding', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  assert.match(css, /\.presenter-menu-panel ul \{\s*list-style: none;\s*margin: 0;\s*padding: 0;\s*\}/);
  const marker = css.match(/\.console-menu\[open\] > \.console-nav-list a\[aria-current="page"\]::after \{([^}]*)\}/);
  assert.ok(marker, 'the open Menu marker rule exists');
  assert.match(marker[1], /left: var\(--space-1\);/, 'the 3px marker sits at 8px, clear of the 16px text inset');
});

test('the console header gives a visible way back to the storefront at every width', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  assert.match(header, /<a class="header-storefront" href="\/" target="merchant-storefront" data-storefront-return>[\s\S]*Storefront[\s\S]*\(leaves the console\)/);
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  const rule = css.match(/\.header-storefront \{([^}]*)\}/);
  assert.ok(rule, 'the storefront button has a rule');
  // Outlined, not filled: each page keeps one filled accent button for its own action.
  assert.match(rule[1], /background: var\(--color-surface\)/);
  assert.match(rule[1], /border: 2px solid var\(--color-accent\)/);
  assert.match(rule[1], /color: var\(--color-accent\)/);
  assert.doesNotMatch(rule[1], /transition/, 'no transition');
  assert.match(rule[1], /min-height: 44px/);
  assert.doesNotMatch(css, /\.header-storefront \{\s*display: none;/, 'it is never hidden on narrow screens');
});

test('the Presenter menu marks the current section with a soft fill, not an inset shadow or accent border', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  const current = css.match(/\.presenter-menu\.is-current > summary \{([^}]*)\}/);
  assert.ok(current, 'the current rule exists');
  assert.doesNotMatch(current[1], /border-color: var\(--color-accent\)/);
  assert.doesNotMatch(current[1], /box-shadow/, 'an inset shadow reads as a border inside the button');
  assert.match(current[1], /background: var\(--color-accent-soft\)/);
  assert.match(current[1], /font-weight: 600/);
});
