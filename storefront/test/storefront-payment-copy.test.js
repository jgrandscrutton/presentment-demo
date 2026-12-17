'use strict';

// Copy and feedback styling in the storefront payment script.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('the storefront wallet script names no browser it cannot verify and carries no availability note', () => {
  const script = fs.readFileSync(path.join(root, 'public', 'scripts', 'storefront-payment.js'), 'utf8');
  assert.doesNotMatch(script, /data-wallet-availability/);
  assert.doesNotMatch(script, /Chrome/);
});

test('progress text during a card payment uses the neutral busy colour, and only errors keep the red', () => {
  const script = fs.readFileSync(path.join(root, 'public', 'scripts', 'storefront-payment.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public', 'css', 'style.css'), 'utf8');
  assert.match(script, /feedback\.classList\.add\('is-busy'\);\s*feedback\.textContent = 'Processing securely…';/);
  assert.match(script, /cardFeedback\.classList\.add\('is-busy'\); cardFeedback\.textContent = 'Authenticating your card…';/);
  assert.match(script, /feedback\.classList\.remove\('is-busy'\);\s*cardFeedback\?\.classList\.remove\('is-busy'\);/);
  const base = css.match(/\.payment-feedback \{[^}]*\}/);
  assert.ok(base && /color: #9b2c2c/.test(base[0]), 'the error red stays on the base rule');
  const busy = css.match(/\.payment-feedback\.is-busy \{([^}]*)\}/);
  assert.ok(busy, 'the busy rule exists');
  assert.doesNotMatch(busy[1], /9b2c2c/);
  assert.match(busy[1], /color: #2C2E2F/);
});
