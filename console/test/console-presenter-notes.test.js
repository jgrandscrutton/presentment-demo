'use strict';

// The presenter notes panel: opened in place from the Presenter menu on every page,
// its content, its focus ring, and how Escape, its close button and the hash behave.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CONSOLE_PAGES } = require('../pages');
const { elementStub, loadConsolePage } = require('./support/console-page-stubs');

const ROOT = path.join(__dirname, '..');

test('the notes panel shows a focus ring for keyboard focus only', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  const hidden = css.match(/\.presenter-notes:focus \{([^}]*)\}/);
  assert.ok(hidden, 'the mouse-focus rule exists');
  assert.match(hidden[1], /outline: none/);
  const visible = css.match(/\.presenter-notes:focus-visible \{([^}]*)\}/);
  assert.ok(visible, 'the keyboard focus rule exists');
  assert.match(visible[1], /outline: 2px solid var\(--focus-ring\)/);
  assert.match(visible[1], /outline-offset: 2px/);
});

test('the Presenter menu opens the notes in place, the footer keeps only the disclaimer, and the panel is shared', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  assert.match(header, /<button type="button" aria-controls="presenter-notes" aria-expanded="false">Presenter notes<\/button>/);
  assert.doesNotMatch(header, /#presenter-notes/, 'the menu no longer links to a runner hash');
  for (const label of ['Readiness check', 'Routing rules']) {
    assert.ok(CONSOLE_PAGES.some((page) => page.group === 'presenter' && page.label === label), label);
  }
  assert.match(header, />Reset demo</, 'Reset demo is the one Presenter item that is not a page');

  const footer = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'footer.hbs'), 'utf8');
  assert.match(footer, /No real money moves\./);
  assert.doesNotMatch(footer, /Back to Activity/, 'the header and the logo already cover Activity');
  assert.match(footer, /\{\{> console\/presenter-notes\}\}/);

  const notes = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'presenter-notes.hbs'), 'utf8');
  assert.match(notes, /<aside id="presenter-notes"[^>]*\bhidden>/);
  assert.match(notes, /<button id="presenter-notes-close" class="secondary-button" type="button">/);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'views', 'payments.hbs'), 'utf8'), /id="presenter-notes"/, 'the runner no longer carries its own copy');
});

test('the presenter notes name no currency codes, run the lead presets in order, and drop the billing note', () => {
  const notes = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'presenter-notes.hbs'), 'utf8');
  assert.doesNotMatch(notes, /\b(GBP|EUR|USD)\b/, 'no currency codes in the notes');

  const running = notes.match(/<h3>Running order<\/h3>[\s\S]*?<ol class="presenter-notes-list">([\s\S]*?)<\/ol>/);
  assert.ok(running, 'the running order list exists');
  const items = [...running[1].matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1]);
  assert.equal(items.length, 4);
  assert.match(items[0], /home one-time purchase/);
  assert.match(items[1], /bank check/);
  assert.match(items[2], /^PayPal:/);
  assert.match(items[3], /^Recurring billing:/);
  assert.match(notes, /This Sandbox may have fewer than four/);
  assert.match(notes, /With no bank check route, bank decline takes the fourth lead slot/);
  assert.match(notes, /With no PayPal route, the PayPal item is left out and recurring billing moves up/);
  assert.match(notes, /With neither a bank check nor PayPal, the lead presets are the home purchase, recurring billing and bank decline, in that order/);
  assert.doesNotMatch(notes, /The four lead presets/);
  assert.match(notes, /Under More payment types: bank decline/);

  assert.doesNotMatch(notes, /billing models|Billing models|linked from the presenter bar/i, 'the stale billing note is gone');
  assert.match(notes, /<h3>Also available<\/h3>/);
  assert.match(notes, /\{\{#each \(alsoAvailableEntries\)\}\}/);
});

test('the notes panel renders in the footer of every console page, with Also available from the story data', async () => {
  const { createViewEngine } = require('../view-engine');
  const { ALSO_AVAILABLE } = require('../presentation/story');
  const template = createViewEngine();
  const footer = await template.render(path.join(ROOT, 'views', 'partials', 'console', 'footer.hbs'), {});
  assert.match(footer, /<aside id="presenter-notes" class="presenter-notes"[^>]*hidden>/);
  for (const entry of ALSO_AVAILABLE) {
    assert.ok(footer.includes(entry.name.replace(/&/g, '&amp;')), `Also available lists ${entry.name}`);
  }

  // Error pages get no res.locals, so the panel must not depend on them.
  const errorHtml = await template.render(path.join(ROOT, 'views', 'error.hbs'), {
    layout: false, title: 'x', heading: 'x', message: 'y', action: { label: 'Back to Activity', href: '/demo/log' },
  });
  assert.equal((errorHtml.match(/id="presenter-notes"/g) || []).length, 1, 'one panel on the error page');
  assert.match(errorHtml, /<aside id="presenter-notes"/);
});

function notesPage(options = {}) {
  const panel = elementStub({ id: 'presenter-notes', tabindex: '-1' });
  panel.hidden = true;
  const close = elementStub({ id: 'presenter-notes-close' });
  const menu = elementStub({ open: '' });
  const opener = elementStub({ 'aria-controls': 'presenter-notes', 'aria-expanded': 'false' });
  opener.closest = (selector) => (selector === 'details' ? menu : null);
  const page = loadConsolePage({
    ...options,
    selectors: { '[aria-controls="presenter-notes"]': [opener] },
    byId: { 'presenter-notes': panel, 'presenter-notes-close': close },
  });
  return { ...page, panel, close, menu, opener };
}

test('the presenter notes open in place from the menu, close on Escape, and return focus to the button', () => {
  const page = notesPage();
  page.doc.fire('DOMContentLoaded');
  assert.equal(page.panel.hidden, true, 'closed on a plain load');

  page.opener.fire('click', { currentTarget: page.opener });
  assert.equal(page.panel.hidden, false, 'the menu opens the panel');
  assert.equal(page.panel.focused, 1, 'the panel takes focus');
  assert.equal(page.opener.getAttribute('aria-expanded'), 'true');
  assert.equal(page.menu.hasAttribute('open'), false, 'the Presenter menu closes behind it');

  page.doc.fire('keydown', { key: 'Escape' });
  assert.equal(page.panel.hidden, true, 'Escape closes the panel');
  assert.equal(page.opener.getAttribute('aria-expanded'), 'false');
  assert.equal(page.opener.focused, 1, 'focus returns to the button');
});

test('the presenter notes close from their own button, clear the hash, and return focus', () => {
  const page = notesPage({ hash: '#presenter-notes' });
  page.doc.fire('DOMContentLoaded');
  assert.equal(page.panel.hidden, false, 'the hash opens the panel on load');

  page.close.fire('click', {});
  assert.equal(page.panel.hidden, true);
  assert.deepEqual(page.replaced, ['/demo/log'], 'the hash is cleared, keeping the path');
  assert.equal(page.location.hash, '');
  assert.equal(page.opener.focused, 0, 'no opener was recorded for a hash open, so focus stays put');

  page.opener.fire('click', { currentTarget: page.opener });
  assert.equal(page.panel.hidden, false, 'the menu opens it again after the hash is cleared');
});

test('the presenter notes open when the hash changes on the same page', () => {
  const page = notesPage({});
  page.doc.fire('DOMContentLoaded');
  page.location.hash = '#presenter-notes';
  page.fireWindow('hashchange', {});
  assert.equal(page.panel.hidden, false);
});
