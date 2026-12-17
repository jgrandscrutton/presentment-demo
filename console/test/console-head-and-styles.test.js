'use strict';

// What the console's head and footer load, and its shared styles: favicon, script
// order, accent colour, focus ring and base layer. The storefront loads none of it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('the storefront engine has no console partials, and the storefront layout loads no console script or stylesheet', () => {
  const app = fs.readFileSync(path.join(ROOT, '..', 'storefront', 'app.js'), 'utf8');
  assert.doesNotMatch(app, /namespace: 'console'|CONSOLE_PARTIALS_DIRECTORY/, 'the console partials directory is not registered with the storefront');
  assert.match(app, /partialsDir: path\.join\(__dirname, 'views', 'partials'\)/);
  const layout = fs.readFileSync(path.join(ROOT, '..', 'storefront', 'views', 'layouts', 'main.hbs'), 'utf8');
  assert.doesNotMatch(layout, /\/scripts\/console\//);
  assert.doesNotMatch(layout, /\/css\/console\//);
  assert.doesNotMatch(layout, /\{\{>\s*console\//, 'no console partial is included');
  assert.doesNotMatch(layout, /3\.134\.0/);
  assert.match(layout, /3\.148\.0\/js\/three-d-secure\.min\.js/);
});

test('the console head serves an inline favicon, so the browser never requests a missing icon', () => {
  const head = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'head.hbs'), 'utf8');
  assert.match(head, /<link rel="icon" href="data:image\/svg\+xml,/);
  assert.doesNotMatch(head, /favicon\.ico/);
});

test('the console uses the storefront indigo accent, with one focus ring and no blue', () => {
  const tokens = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'tokens.css'), 'utf8');
  assert.match(tokens, /--color-accent:\s*#2e2da8;/);
  assert.match(tokens, /--color-accent-hover:\s*#1a1975;/);
  assert.match(tokens, /--color-focus-ring:\s*#2e2da8;/);
  assert.match(tokens, /--focus-ring:\s*#2e2da8;/);
  assert.match(tokens, /--color-primary-soft:\s*var\(--color-accent-soft\);/);
  assert.match(tokens, /--color-accent-decor:\s*#6c6bdd;/);
  assert.match(tokens, /--text-3xl:\s*40px;/);
  for (const file of ['tokens.css', 'base.css']) {
    const source = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', file), 'utf8');
    // The old blue is written with a character class so this file does not
    // itself trip a plain-text grep for the retired colour.
    assert.doesNotMatch(source, /2563[e]b|1d4[e]d8|eff6ff/i, file);
  }
});

test('the base layer reserves the scrollbar gutter and has one notice pattern and a panel title', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'base.css'), 'utf8');
  assert.match(css, /html \{[^}]*scrollbar-gutter: stable;/);
  for (const variant of ['info', 'success', 'warning', 'failed']) {
    assert.match(css, new RegExp(`\\.notice--${variant} \\{`), `notice--${variant}`);
  }
  assert.match(css, /\.panel-title \{[^}]*font-size: var\(--text-lg\);[^}]*font-weight: 600;[^}]*line-height: 28px;/);
});

test('the console footer has no inline script, so common.js alone sets up the console', () => {
  const footer = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'footer.hbs'), 'utf8');
  assert.doesNotMatch(footer, /<script/);
  assert.doesNotMatch(footer, /applyStoredState/);
});

test('the console head loads the labels script after common.js, with the indigo favicon', () => {
  const head = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'head.hbs'), 'utf8');
  assert.match(head, /fill='%232e2da8'/);
  assert.doesNotMatch(head, /2563[e]b/);
  const common = head.indexOf('/scripts/console/common.js');
  const labels = head.indexOf('/scripts/console/labels.js');
  assert.ok(common > 0 && labels > common, 'labels.js follows common.js');
});
