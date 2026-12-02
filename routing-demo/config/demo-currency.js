'use strict';

// Re-export: the demo FX rate table and zero-decimal list live in lib/money/.
const {
  BRAINTREE_ZERO_DECIMAL_CURRENCIES,
} = require('../lib/money/currency');
const {
  BRAINTREE_CURRENCIES,
  DEMO_FX_METADATA,
  DEMO_GBP_RATES,
} = require('../lib/money/demo-fx');

module.exports = {
  BRAINTREE_CURRENCIES,
  BRAINTREE_ZERO_DECIMAL_CURRENCIES,
  DEMO_FX_METADATA,
  DEMO_GBP_RATES,
};
