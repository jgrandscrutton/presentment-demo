'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { REPO_ROOT, RUNTIME_DIRECTORY, PAYMENTS_DB_FILE } = require('../paths');

const STORE_MODULE = path.join(__dirname, '..', 'services', 'payment-store.js');

// Loads the payment store in a child process where DatabaseSync and mkdirSync
// only record their arguments, so nothing is opened or created on disk. Returns
// the database files the default store would have opened.
function databasesOpenedBy(env) {
  const probe = `
    const fs = require('node:fs');
    const sqlite = require('node:sqlite');
    const opened = [];
    fs.mkdirSync = () => {};
    sqlite.DatabaseSync = class { constructor(file) { opened.push(file); throw new Error('probe stop'); } };
    try { require(${JSON.stringify(STORE_MODULE)}).createPaymentStore(); } catch (error) { /* expected */ }
    process.stdout.write(JSON.stringify(opened));
  `;
  const result = spawnSync(process.execPath, ['-e', probe], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('storefront runtime paths resolve to the repository data/runtime folder', () => {
  assert.equal(REPO_ROOT, path.resolve(__dirname, '..', '..'));
  assert.equal(RUNTIME_DIRECTORY, path.join(REPO_ROOT, 'data', 'runtime'));
  assert.equal(PAYMENTS_DB_FILE, path.join(REPO_ROOT, 'data', 'runtime', 'payments.sqlite'));
});

test('the default payment store opens data/runtime/payments.sqlite once, so the session store shares that file', () => {
  const env = { ...process.env };
  delete env.PAYMENTS_DB_PATH;
  assert.deepEqual(databasesOpenedBy(env), [PAYMENTS_DB_FILE]);
});

test('PAYMENTS_DB_PATH still overrides the default payment store file', () => {
  const override = path.join(os.tmpdir(), 'storefront-runtime-paths-probe.sqlite');
  assert.deepEqual(databasesOpenedBy({ ...process.env, PAYMENTS_DB_PATH: override }), [override]);
});
