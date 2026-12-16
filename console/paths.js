'use strict';

/**
 * Locations of the console's local runtime state. Used by start-up, the routing
 * rules editor and the tests that check where state lives.
 */

const path = require('node:path');

// The repository that hosts the console (this folder's parent).
const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * Resolve the folder that holds the console's local runtime state (event log,
 * presenter routing policy and its baseline). It lives under data/runtime/,
 * which the host already ignores, and can be moved with ROUTING_DEMO_DATA_DIR.
 */
function resolveDataDirectory(environment = process.env) {
  const configured =
    typeof environment.ROUTING_DEMO_DATA_DIR === 'string'
      ? environment.ROUTING_DEMO_DATA_DIR.trim()
      : '';

  return configured
    ? path.resolve(REPO_ROOT, configured)
    : path.join(REPO_ROOT, 'data', 'runtime', 'routing-demo');
}

const DATA_DIRECTORY = resolveDataDirectory();

module.exports = Object.freeze({
  REPO_ROOT,
  DATA_DIRECTORY,
  EVENTS_FILE: path.join(DATA_DIRECTORY, 'events.json'),
  POLICIES_DIRECTORY: path.join(DATA_DIRECTORY, 'routing-policies'),
  // Earlier builds kept the presenter's policy here, at the repository root.
  LEGACY_POLICIES_DIRECTORY: path.join(REPO_ROOT, 'config', 'routing-policies'),
  resolveDataDirectory,
});
