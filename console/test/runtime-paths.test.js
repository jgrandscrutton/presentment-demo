'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  REPO_ROOT,
  EVENTS_FILE,
  DATA_DIRECTORY,
  POLICIES_DIRECTORY,
  LEGACY_POLICIES_DIRECTORY,
  resolveDataDirectory,
} = require('../paths');

const RUNTIME_DIRECTORY = path.join(REPO_ROOT, 'data', 'runtime');

test('console runtime paths keep their absolute locations under data/runtime', () => {
  assert.equal(REPO_ROOT, path.resolve(__dirname, '..', '..'));
  // The default console data folder, when ROUTING_DEMO_DATA_DIR is not set.
  assert.equal(resolveDataDirectory({}), path.join(RUNTIME_DIRECTORY, 'routing-demo'));
  assert.equal(EVENTS_FILE, path.join(DATA_DIRECTORY, 'events.json'));
  assert.equal(POLICIES_DIRECTORY, path.join(DATA_DIRECTORY, 'routing-policies'));
  // The event log that predates the console folder is read from the same place as before.
  const startupSource = fs.readFileSync(path.join(__dirname, '..', 'startup.js'), 'utf8');
  assert.match(startupSource, /legacyEventsFile = path\.join\(REPO_ROOT, 'data', 'runtime', 'events\.json'\)/);
});

test('the one-time legacy import still reads the repository root config/routing-policies folder', () => {
  assert.equal(LEGACY_POLICIES_DIRECTORY, path.join(REPO_ROOT, 'config', 'routing-policies'));
  const startupSource = fs.readFileSync(path.join(__dirname, '..', 'startup.js'), 'utf8');
  assert.match(startupSource, /legacyPoliciesDirectory = LEGACY_POLICIES_DIRECTORY/);
});

test('every entry point that loads .env reads <repo>/.env', () => {
  const entryPoints = [
    path.join(REPO_ROOT, 'server.js'),
    path.join(REPO_ROOT, 'console', 'webhook-server.js'),
    path.join(REPO_ROOT, 'console', 'scripts', 'verify-routing.js'),
    path.join(REPO_ROOT, 'console', 'scripts', 'verify-lifecycle.js'),
    path.join(REPO_ROOT, 'console', 'scripts', 'verify-recurring.js'),
  ];
  for (const file of entryPoints) {
    const source = fs.readFileSync(file, 'utf8');
    // The first path.join(__dirname, ...) in each file is its dotenv path.
    const call = source.match(/join\(__dirname((?:, '[^']+')+)\)/);
    assert.ok(call, `${path.relative(REPO_ROOT, file)} builds its .env path from __dirname`);
    const segments = [...call[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
    assert.equal(segments.at(-1), '.env', `${path.relative(REPO_ROOT, file)} loads .env`);
    assert.equal(
      path.join(path.dirname(file), ...segments),
      path.join(REPO_ROOT, '.env'),
      `${path.relative(REPO_ROOT, file)} reads <repo>/.env`
    );
  }
});
