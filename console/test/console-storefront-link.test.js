'use strict';

// The console's way back to the storefront tab: the window name, the stored
// storefront path, and how the link follows it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { elementStub, loadConsolePage } = require('./support/console-page-stubs');

function storefrontLink(href = '/') {
  return elementStub({ href, target: 'merchant-storefront', 'data-storefront-return': '' });
}

test('the console names its window merchant-console only where the storefront return link is', () => {
  const consolePage = loadConsolePage({ selectors: { '[data-storefront-return]': [storefrontLink()] } });
  consolePage.doc.fire('DOMContentLoaded');
  assert.equal(consolePage.context.name, 'merchant-console');

  // A console page without the storefront return link keeps its own window name.
  const storefront = loadConsolePage({});
  storefront.doc.fire('DOMContentLoaded');
  assert.notEqual(storefront.context.name, 'merchant-console');
});

test('the stored storefront path is kept only when it names a page on this site outside the console and API', () => {
  const { context } = loadConsolePage({});
  const safe = context.MerchantDemo.safeStorefrontPath;

  const kept = {
    '/cart?x=1': '/cart?x=1',
    '/': '/',
    '/devices': '/devices',
    '/demos': '/demos',
    '/plans/basic?tab=1': '/plans/basic?tab=1',
  };
  for (const [input, output] of Object.entries(kept)) assert.equal(safe(input), output, input);

  const rejected = [
    '//evil',
    '/\\evil',
    '/\t/evil',
    '/demo/log',
    '/DEMO/log',
    '/api/x',
    '/health',
    'https://evil',
    '',
    null,
    undefined,
    42,
    '/cart/../demo/log',
  ];
  for (const input of rejected) assert.equal(safe(input), '/', JSON.stringify(input));
});

test('the storefront link follows the stored path on load, on click and when another tab records a page', () => {
  const link = storefrontLink();
  const page = loadConsolePage({
    selectors: { '[data-storefront-return]': [link] },
    local: { 'merchantCo.storefrontPath': '/cart?x=1' },
  });
  page.doc.fire('DOMContentLoaded');
  assert.equal(link.getAttribute('href'), '/cart?x=1', 'refreshed on load');

  page.context.localStorage.setItem('merchantCo.storefrontPath', '/plans');
  page.doc.fire('click', { target: { closest: (selector) => (selector === '[data-storefront-return]' ? link : null) } });
  assert.equal(link.getAttribute('href'), '/plans', 'refreshed on click, before the browser follows it');

  page.context.localStorage.setItem('merchantCo.storefrontPath', '//evil');
  page.fireWindow('storage', { key: 'merchantCo.storefrontPath' });
  assert.equal(link.getAttribute('href'), '/', 'a poisoned path falls back to the home page');

  page.context.localStorage.setItem('merchantCo.storefrontPath', '/devices');
  page.fireWindow('storage', { key: 'merchantCo.consoleView' });
  assert.equal(link.getAttribute('href'), '/', 'other keys do not change the link');
  page.fireWindow('storage', { key: null });
  assert.equal(link.getAttribute('href'), '/devices', 'a cleared store refreshes the link');
});
