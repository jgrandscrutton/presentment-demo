'use strict';

// Re-export: currency precision, demo FX and Sandbox amount logic lives in lib/money/.
const {
  BRAINTREE_ZERO_DECIMAL_CURRENCIES,
  compareCurrencyAmounts,
  formatCurrencyAmount,
  fromMinorUnits,
  getCurrencyAmountRange,
  getCurrencyDecimalPlaces,
  getCurrencySymbol,
  normalizeAmount,
  normalizeCurrencyCode,
  subtractCurrencyAmounts,
  sumCurrencyAmounts,
  toMinorUnits,
  validateCanonicalAmount,
} = require('../money/currency');
const {
  BRAINTREE_CURRENCIES,
  DEMO_FX_METADATA,
  convertGbpAmount,
  getDemoAmount,
  getDemoRate,
  getVerificationAmount,
  validateDemoRatesForCurrencies,
} = require('../money/demo-fx');
const {
  SANDBOX_EXPECTED_OUTCOMES,
  SANDBOX_OUTCOME_AMOUNTS,
  getSandboxOutcomeAmount,
  validateDemoPaymentAmount,
} = require('../money/sandbox-amounts');

module.exports = {
  BRAINTREE_CURRENCIES,
  BRAINTREE_ZERO_DECIMAL_CURRENCIES,
  DEMO_FX_METADATA,
  SANDBOX_EXPECTED_OUTCOMES,
  SANDBOX_OUTCOME_AMOUNTS,
  compareCurrencyAmounts,
  convertGbpAmount,
  fromMinorUnits,
  formatCurrencyAmount,
  getCurrencyAmountRange,
  getCurrencyDecimalPlaces,
  getCurrencySymbol,
  getDemoAmount,
  getDemoRate,
  getSandboxOutcomeAmount,
  getVerificationAmount,
  normalizeAmount,
  normalizeCurrencyCode,
  subtractCurrencyAmounts,
  sumCurrencyAmounts,
  toMinorUnits,
  validateCanonicalAmount,
  validateDemoPaymentAmount,
  validateDemoRatesForCurrencies,
};
