'use strict';

// Currency precision, canonical amount validation, minor-unit arithmetic and
// display formatting. Demo FX rates and Sandbox trigger amounts build on these
// primitives in sibling modules.

// Source: https://developer.paypal.com/braintree/docs/reference/general/currencies
// The Braintree reference marks these currencies with an asterisk and states
// that marked currencies do not accept decimal places.
const BRAINTREE_ZERO_DECIMAL_CURRENCIES = Object.freeze([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'LAK',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const WHOLE_AMOUNT_PATTERN = /^\d+$/;
const TWO_DECIMAL_AMOUNT_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const ZERO_DECIMAL_CURRENCIES = new Set(BRAINTREE_ZERO_DECIMAL_CURRENCIES);
const MINOR_UNIT_FACTOR = 100n;
const TWO_DECIMAL_MAXIMUM_MINOR_UNITS = 199999n;
const ZERO_DECIMAL_MAXIMUM_UNITS = 1999n;

function normalizeCurrencyCode(currency) {
  const normalized = typeof currency === 'string' ? currency.trim().toUpperCase() : '';

  if (!CURRENCY_CODE_PATTERN.test(normalized)) {
    throw new TypeError('currency must be a three-letter currency code');
  }

  return normalized;
}

function getCurrencyDecimalPlaces(currency) {
  const normalized = normalizeCurrencyCode(currency);
  return ZERO_DECIMAL_CURRENCIES.has(normalized) ? 0 : 2;
}

function getCurrencyAmountRange(currency) {
  const normalized = normalizeCurrencyCode(currency);
  const decimalPlaces = getCurrencyDecimalPlaces(normalized);

  return Object.freeze(decimalPlaces === 0
    ? {
        currency: normalized,
        decimalPlaces,
        minimum: '1',
        maximum: '1999',
        step: '1',
      }
    : {
        currency: normalized,
        decimalPlaces,
        minimum: '0.01',
        maximum: '1999.99',
        step: '0.01',
      });
}

function invalidAmount(currency, decimalPlaces, range, code, message) {
  return Object.freeze({
    valid: false,
    amount: null,
    currency,
    decimalPlaces,
    minimum: range.minimum,
    maximum: range.maximum,
    code,
    message,
  });
}

// Trims strings and stringifies finite numbers; anything else becomes ''.
function amountText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function amountPatternFor(decimalPlaces) {
  return decimalPlaces === 0 ? WHOLE_AMOUNT_PATTERN : TWO_DECIMAL_AMOUNT_PATTERN;
}

// Expects text already matched by amountPatternFor(decimalPlaces).
function textToMinorUnits(text, decimalPlaces) {
  const [wholePart, fractionalPart = ''] = text.split('.');
  return (BigInt(wholePart) * (10n ** BigInt(decimalPlaces))) + BigInt(
    decimalPlaces === 0 ? '0' : fractionalPart.padEnd(decimalPlaces, '0')
  );
}

function validateCanonicalAmount(rawAmount, currency) {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  const range = getCurrencyAmountRange(normalizedCurrency);
  const { decimalPlaces } = range;
  const text = amountText(rawAmount);

  if (!text) {
    return invalidAmount(
      normalizedCurrency,
      decimalPlaces,
      range,
      'AMOUNT_REQUIRED',
      'Enter an amount.'
    );
  }

  if (!amountPatternFor(decimalPlaces).test(text)) {
    const message = decimalPlaces === 0
      ? `Enter a whole-number amount for ${normalizedCurrency}; decimal points are not allowed.`
      : `Enter an amount for ${normalizedCurrency} with no more than two decimal places.`;

    return invalidAmount(
      normalizedCurrency,
      decimalPlaces,
      range,
      'AMOUNT_FORMAT_INVALID',
      message
    );
  }

  const units = textToMinorUnits(text, decimalPlaces);
  const minimumUnits = 1n;
  const maximumUnits = decimalPlaces === 0
    ? ZERO_DECIMAL_MAXIMUM_UNITS
    : TWO_DECIMAL_MAXIMUM_MINOR_UNITS;

  if (units < minimumUnits || units > maximumUnits) {
    return invalidAmount(
      normalizedCurrency,
      decimalPlaces,
      range,
      'AMOUNT_OUT_OF_RANGE',
      `Enter an amount from ${range.minimum} to ${range.maximum} ${normalizedCurrency}.`
    );
  }

  return Object.freeze({
    valid: true,
    amount: formatMinorUnits(units, decimalPlaces),
    currency: normalizedCurrency,
    decimalPlaces,
    minimum: range.minimum,
    maximum: range.maximum,
    code: null,
    message: null,
  });
}

function normalizeAmount(rawAmount, currency) {
  const validation = validateCanonicalAmount(rawAmount, currency);
  return validation.valid ? validation.amount : null;
}

function parsePositiveDecimal(value, name) {
  const text = amountText(value);

  if (!DECIMAL_PATTERN.test(text)) {
    throw new TypeError(`${name} must be a non-negative decimal value`);
  }

  const [wholePart, fractionalPart = ''] = text.split('.');
  const digits = `${wholePart}${fractionalPart}`;

  return {
    numerator: BigInt(digits),
    denominator: 10n ** BigInt(fractionalPart.length),
  };
}

function divideRoundHalfUp(numerator, denominator) {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

function formatMinorUnits(units, decimalPlaces) {
  if (decimalPlaces === 0) {
    return units.toString();
  }

  const factor = 10n ** BigInt(decimalPlaces);
  return `${units / factor}.${(units % factor).toString().padStart(decimalPlaces, '0')}`;
}

function toMinorUnits(rawAmount, currency, { allowZero = true } = {}) {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  const decimalPlaces = getCurrencyDecimalPlaces(normalizedCurrency);
  const text = amountText(rawAmount);

  if (!text) {
    throw new TypeError('amount is required');
  }

  if (!amountPatternFor(decimalPlaces).test(text)) {
    throw new TypeError(
      decimalPlaces === 0
        ? `amount must be a whole number for ${normalizedCurrency}`
        : `amount must have no more than two decimal places for ${normalizedCurrency}`
    );
  }

  const units = textToMinorUnits(text, decimalPlaces);

  if (!allowZero && units === 0n) {
    throw new RangeError('amount must be greater than zero');
  }

  return units;
}

function fromMinorUnits(rawUnits, currency) {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  const decimalPlaces = getCurrencyDecimalPlaces(normalizedCurrency);
  let units;

  if (typeof rawUnits === 'bigint') {
    units = rawUnits;
  } else if (
    typeof rawUnits === 'number' &&
    Number.isSafeInteger(rawUnits) &&
    rawUnits >= 0
  ) {
    units = BigInt(rawUnits);
  } else if (typeof rawUnits === 'string' && /^\d+$/.test(rawUnits.trim())) {
    units = BigInt(rawUnits.trim());
  } else {
    throw new TypeError('minor units must be a non-negative integer');
  }

  if (units < 0n) {
    throw new TypeError('minor units must be a non-negative integer');
  }

  return formatMinorUnits(units, decimalPlaces);
}

function compareCurrencyAmounts(left, right, currency) {
  const leftUnits = toMinorUnits(left, currency);
  const rightUnits = toMinorUnits(right, currency);
  return leftUnits === rightUnits ? 0 : leftUnits < rightUnits ? -1 : 1;
}

function sumCurrencyAmounts(amounts, currency) {
  if (!Array.isArray(amounts)) {
    throw new TypeError('amounts must be an array');
  }

  const total = amounts.reduce(
    (sum, amount) => sum + toMinorUnits(amount, currency),
    0n
  );
  return fromMinorUnits(total, currency);
}

function subtractCurrencyAmounts(minuend, subtrahend, currency) {
  const difference = toMinorUnits(minuend, currency) - toMinorUnits(subtrahend, currency);
  if (difference < 0n) {
    throw new RangeError('currency amount subtraction cannot produce a negative value');
  }

  return fromMinorUnits(difference, currency);
}

function parseDisplayAmount(amount) {
  const parsed = parsePositiveDecimal(amount, 'amount');
  const numericAmount = Number(parsed.numerator) / Number(parsed.denominator);

  if (!Number.isFinite(numericAmount)) {
    throw new RangeError('amount is too large to display');
  }

  return numericAmount;
}

function formatCurrencyAmount(amount, currency, locale = 'en-GB') {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  const decimalPlaces = getCurrencyDecimalPlaces(normalizedCurrency);

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: normalizedCurrency,
    currencyDisplay: 'symbol',
    minimumFractionDigits: decimalPlaces,
    maximumFractionDigits: decimalPlaces,
  }).format(parseDisplayAmount(amount));
}

function getCurrencySymbol(currency, locale = 'en-GB') {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  const decimalPlaces = getCurrencyDecimalPlaces(normalizedCurrency);
  const parts = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: normalizedCurrency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: decimalPlaces,
    maximumFractionDigits: decimalPlaces,
  }).formatToParts(0);

  return parts.find((part) => part.type === 'currency')?.value ?? normalizedCurrency;
}

module.exports = {
  BRAINTREE_ZERO_DECIMAL_CURRENCIES,
  DECIMAL_PATTERN,
  amountText,
  compareCurrencyAmounts,
  divideRoundHalfUp,
  formatCurrencyAmount,
  formatMinorUnits,
  fromMinorUnits,
  getCurrencyAmountRange,
  getCurrencyDecimalPlaces,
  getCurrencySymbol,
  invalidAmount,
  normalizeAmount,
  normalizeCurrencyCode,
  parsePositiveDecimal,
  subtractCurrencyAmounts,
  sumCurrencyAmounts,
  textToMinorUnits,
  toMinorUnits,
  validateCanonicalAmount,
};
