'use strict';

// Sandbox trigger amounts (the amounts Braintree Sandbox turns into declines or
// rejections) and the validation of a payment amount against the chosen outcome.
// Used by the demo scenarios, one-time payments and the payment configuration.

const {
  amountText,
  fromMinorUnits,
  getCurrencyAmountRange,
  getCurrencyDecimalPlaces,
  invalidAmount,
  normalizeCurrencyCode,
  toMinorUnits,
  validateCanonicalAmount,
} = require('./currency');

// These are Braintree Sandbox trigger amounts, expressed as whole major units.
// They are intentionally not converted with the storefront's fixed demo FX
// rates: Braintree applies these test outcomes regardless of processing currency.
const SANDBOX_EXPECTED_OUTCOMES = Object.freeze({
  approved: Object.freeze({
    key: 'approved',
    label: 'Approved payment',
    amount: null,
  }),
  processor_declined: Object.freeze({
    key: 'processor_declined',
    label: 'Processor decline',
    amount: '2001',
  }),
  gateway_rejected: Object.freeze({
    key: 'gateway_rejected',
    label: 'Gateway rejection',
    amount: '5001',
  }),
});

const SANDBOX_OUTCOME_AMOUNTS = Object.freeze(Object.fromEntries(
  Object.entries(SANDBOX_EXPECTED_OUTCOMES)
    .filter(([, outcome]) => outcome.amount !== null)
    .map(([key, outcome]) => [key, outcome.amount])
));

function getSandboxOutcomeAmount(currency, expectedOutcome) {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  const configuredAmount = SANDBOX_OUTCOME_AMOUNTS[expectedOutcome];

  if (!configuredAmount) {
    throw new RangeError(
      `No Braintree Sandbox trigger amount is configured for ${String(expectedOutcome)}`
    );
  }

  return getCurrencyDecimalPlaces(normalizedCurrency) === 0
    ? configuredAmount
    : `${configuredAmount}.00`;
}

function validateDemoPaymentAmount(
  rawAmount,
  currency,
  expectedOutcome = 'approved'
) {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  if (expectedOutcome === 'approved') {
    return validateCanonicalAmount(rawAmount, normalizedCurrency);
  }

  const range = getCurrencyAmountRange(normalizedCurrency);
  const { decimalPlaces } = range;
  if (!Object.hasOwn(SANDBOX_OUTCOME_AMOUNTS, expectedOutcome)) {
    return invalidAmount(
      normalizedCurrency,
      decimalPlaces,
      range,
      'EXPECTED_OUTCOME_INVALID',
      'Choose a supported sandbox outcome.'
    );
  }

  const expectedAmount = getSandboxOutcomeAmount(normalizedCurrency, expectedOutcome);
  const sandboxRange = {
    minimum: expectedAmount,
    maximum: expectedAmount,
  };
  const text = amountText(rawAmount);

  if (!text) {
    return invalidAmount(
      normalizedCurrency,
      decimalPlaces,
      sandboxRange,
      'AMOUNT_REQUIRED',
      'Enter an amount.'
    );
  }

  let normalizedAmount;
  try {
    normalizedAmount = fromMinorUnits(
      toMinorUnits(text, normalizedCurrency, { allowZero: false }),
      normalizedCurrency
    );
  } catch (error) {
    const message = decimalPlaces === 0
      ? `Enter a whole-number amount for ${normalizedCurrency}; decimal points are not allowed.`
      : `Enter an amount for ${normalizedCurrency} with no more than two decimal places.`;
    return invalidAmount(
      normalizedCurrency,
      decimalPlaces,
      sandboxRange,
      'AMOUNT_FORMAT_INVALID',
      error instanceof RangeError ? 'Enter an amount greater than zero.' : message
    );
  }

  if (normalizedAmount !== expectedAmount) {
    return invalidAmount(
      normalizedCurrency,
      decimalPlaces,
      sandboxRange,
      'SANDBOX_AMOUNT_MISMATCH',
      `${SANDBOX_EXPECTED_OUTCOMES[expectedOutcome].label} uses exactly ` +
        `${expectedAmount} ${normalizedCurrency} in the Braintree Sandbox.`
    );
  }

  return Object.freeze({
    valid: true,
    amount: expectedAmount,
    currency: normalizedCurrency,
    decimalPlaces,
    minimum: expectedAmount,
    maximum: expectedAmount,
    code: null,
    message: null,
  });
}

module.exports = {
  SANDBOX_EXPECTED_OUTCOMES,
  SANDBOX_OUTCOME_AMOUNTS,
  getSandboxOutcomeAmount,
  validateDemoPaymentAmount,
};
