'use strict';

// The console page registry (console/pages.js) drives the header's Menu and Presenter panel.
// Most checks render the header partial for every registry page, so a new page passes them
// unchanged. The order test below pins the agreed labels, so adding a page means updating it too.
// The app-level checks render real views through createConsoleApp, which proves the header gets
// the registry through the app's locals, error pages included.

const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { createConsoleApp } = require('..');
const { createViewEngine } = require('../view-engine');
const { CONSOLE_NAV, CONSOLE_PAGES } = require('../pages');
const { listen, closeServer, baseUrlOf } = require('./support/http');
const { emptyStore } = require('./support/fixtures');

// A page's own router renders its real view with an empty model, so the header is the real one.
function viewRouter(routes) {
  const router = express.Router();
  for (const [route, view] of Object.entries(routes)) {
    router.get(route, (req, res) => res.render(view, { layout: false }));
  }
  return router;
}

function pageRouters() {
  return {
    payments: viewRouter({ '/payments': 'payments' }),
    activity: viewRouter({ '/': 'activity' }),
    disputes: viewRouter({ '/': 'disputes' }),
    readiness: viewRouter({ '/': 'readiness' }),
    routingRules: viewRouter({ '/': 'routing-rules' }),
    reports: viewRouter({ '/': 'reports' }),
    transactionsApi: express.Router(),
    recurringApi: express.Router(),
    api: express.Router(),
  };
}

let server;
let base;
before(async () => {
  server = await listen(express().use(createConsoleApp({ routers: pageRouters(), store: emptyStore() })));
  base = baseUrlOf(server);
});
after(() => closeServer(server));

// The header partial, rendered for one current page key from the registry.
async function renderHeader(current) {
  const engine = createViewEngine();
  const partials = await engine.getPartials();
  const template = engine.handlebars.compile('{{> console/header current=current skipHref="#main" skipLabel="Skip"}}');
  return template({ consoleNav: CONSOLE_NAV, current }, { partials, helpers: engine.helpers });
}

async function getHtml(route) {
  const response = await fetch(base + route, { headers: { accept: 'text/html' } });
  return { status: response.status, html: await response.text() };
}

// The slice of a page from a header marker to the end of the next list.
function listAfter(html, marker) {
  const start = html.indexOf(marker);
  assert.ok(start > 0, `${marker} is on the page`);
  return html.slice(start, html.indexOf('</ul>', start));
}

const MENU = '<ul class="console-nav-list">';
const PRESENTER_PANEL = '<div class="presenter-menu-panel">';
const RESET_DEMO = '<li><a href="/demo/preflight#reset-demo">Reset demo</a></li>';
const PRESENTER_NOTES = '<li><button type="button" aria-controls="presenter-notes" aria-expanded="false">Presenter notes</button></li>';

function linkLine(page, current) {
  return `<li><a href="${page.path}"${page.key === current ? ' aria-current="page"' : ''}>${page.label}</a></li>`;
}

function assertListsExactly(list, lines, message) {
  for (const line of lines) assert.ok(list.includes(line), `${message}: ${line}`);
  assert.equal((list.match(/<li>/g) || []).length, lines.length, `${message}: no other items`);
}

test('the registry has unique keys and paths, and every page sits in a known group', () => {
  const keys = CONSOLE_PAGES.map((page) => page.key);
  const paths = CONSOLE_PAGES.map((page) => page.path);
  assert.equal(new Set(keys).size, keys.length, 'keys are unique');
  assert.equal(new Set(paths).size, paths.length, 'paths are unique');
  for (const page of CONSOLE_PAGES) {
    assert.match(page.path, /^\/demo\//, page.key);
    assert.ok(page.label, page.key);
    assert.ok(['main', 'presenter'].includes(page.group), page.key);
  }
});

test('the registry keeps the agreed order: the main pages, then the Presenter pages', () => {
  assert.deepEqual(CONSOLE_NAV.main.map((page) => page.label), ['Run a payment', 'Activity', 'Disputes', 'Reports']);
  assert.deepEqual(CONSOLE_NAV.presenter.map((page) => page.label), ['Readiness check', 'Routing rules']);
  assert.deepEqual(CONSOLE_NAV.menuGroups.map((group) => group.heading), ['', 'Presenter'], 'only the presenter group is headed');
});

test('every registry page gets the Menu and the Presenter panel, with aria-current on that page only', async () => {
  for (const page of CONSOLE_PAGES) {
    const html = await renderHeader(page.key);
    assertListsExactly(listAfter(html, MENU), CONSOLE_NAV.main.map((entry) => linkLine(entry, page.key)), `${page.key}: Menu`);
    assertListsExactly(listAfter(html, PRESENTER_PANEL), [
      ...CONSOLE_NAV.presenter.map((entry) => linkLine(entry, page.key)),
      RESET_DEMO,
      PRESENTER_NOTES,
    ], `${page.key}: Presenter panel`);
    assert.equal(html.includes('<details class="presenter-menu is-current">'), page.group === 'presenter', `${page.key}: Presenter menu current state`);
  }
});

test('the header keeps the brand, Storefront link and no retired navigation', async () => {
  const html = await renderHeader('log');
  assert.match(html, /<a class="brand" href="\/demo\/log">/);
  assert.match(html, /<a class="header-storefront" href="\/" target="merchant-storefront" data-storefront-return>/);
  assert.doesNotMatch(html, /Start here|\/demo#runner|Routing examples/);
});

test('the app gives real console pages the registry navigation, and error pages too', async () => {
  for (const page of CONSOLE_PAGES.filter((entry) => ['payments', 'log', 'routes'].includes(entry.key))) {
    const response = await getHtml(page.path);
    assert.equal(response.status, 200, page.path);
    assertListsExactly(listAfter(response.html, MENU), CONSOLE_NAV.main.map((entry) => linkLine(entry, page.key)), `${page.path}: Menu`);
  }

  const { status, html } = await getHtml('/demo/not-a-page');
  assert.equal(status, 404);
  assertListsExactly(listAfter(html, MENU), CONSOLE_NAV.main.map((entry) => linkLine(entry, '')), 'error page Menu');
  assert.doesNotMatch(html, /aria-current="page"/, 'no page is current on an error page');
});
