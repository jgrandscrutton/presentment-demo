'use strict';

// Re-export: Braintree Sandbox trigger amounts live in lib/money/sandbox-amounts.js.
const {
  SANDBOX_EXPECTED_OUTCOMES,
  SANDBOX_OUTCOME_AMOUNTS,
} = require('../lib/money/sandbox-amounts');

module.exports = {
  SANDBOX_EXPECTED_OUTCOMES,
  SANDBOX_OUTCOME_AMOUNTS,
};
