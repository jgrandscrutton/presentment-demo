// Where the storefront finds the repository root and its local runtime files. Used by services/payment-store.js and the runtime-paths test.
const path = require('node:path');

// The repository root. storefront/ sits one level below it, like console/ does.
const REPO_ROOT = path.resolve(__dirname, '..');

// Local runtime state (ignored by git). Same absolute location as before the
// storefront moved into its own folder.
const RUNTIME_DIRECTORY = path.join(REPO_ROOT, 'data', 'runtime');
const PAYMENTS_DB_FILE = path.join(RUNTIME_DIRECTORY, 'payments.sqlite');

module.exports = { REPO_ROOT, RUNTIME_DIRECTORY, PAYMENTS_DB_FILE };
