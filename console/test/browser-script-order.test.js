'use strict';

// Pins the browser script lists in support/browser-scripts.js to the script tags the views load,
// so a script added to a view that the test harness does not run (or the reverse) fails here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CONSOLE_SHARED_SCRIPTS, DISPUTES_PAGE_SCRIPTS, PAYMENTS_PAGE_SCRIPTS } = require('./support/browser-scripts');

const VIEWS_DIRECTORY = path.join(__dirname, '..', 'views');

// The local script files a view loads, in document order, without the leading slash the harness uses.
function localScriptsOf(view) {
  const html = fs.readFileSync(path.join(VIEWS_DIRECTORY, view), 'utf8');
  return [...html.matchAll(/<script src="\/(scripts\/[^"]+)"/g)].map((match) => match[1]);
}

test('the console head loads the shared scripts that the harness runs first', () => {
  assert.deepEqual(localScriptsOf('partials/console/head.hbs'), CONSOLE_SHARED_SCRIPTS);
});

test('the disputes page loads exactly the scripts the disputes harness runs, in order', () => {
  assert.deepEqual(localScriptsOf('disputes.hbs'), DISPUTES_PAGE_SCRIPTS);
});

test('the payment runner loads exactly the scripts the payments harness runs after the shared ones', () => {
  assert.deepEqual(localScriptsOf('payments.hbs'), PAYMENTS_PAGE_SCRIPTS.slice(CONSOLE_SHARED_SCRIPTS.length));
});
