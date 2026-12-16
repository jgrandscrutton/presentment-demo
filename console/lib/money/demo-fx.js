'use strict';

// The storefront's fixed demo rates from GBP, the demo amounts and the verification
// amounts derived from them. Used by the console catalog, the scenarios and the
// storefront quote. Never a live FX source.

const {
  DECIMAL_PATTERN,
  amountText,
  divideRoundHalfUp,
  formatMinorUnits,
  fromMinorUnits,
  getCurrencyDecimalPlaces,
  normalizeCurrencyCode,
  parsePositiveDecimal,
  validateCanonicalAmount,
} = require('./currency');

// Fixed illustrative rates expressed as target-currency units per GBP.
// These values intentionally never make a network request and must never be
// presented as current foreign-exchange rates.
const DEMO_GBP_RATES = Object.freeze({
  AED: '4.75',
  AMD: '500',
  AOA: '1200',
  ARS: '1300',
  AUD: '1.95',
  AWG: '2.33',
  AZN: '2.20',
  BAM: '2.30',
  BBD: '2.59',
  BDT: '157',
  BIF: '3800',
  BMD: '1.29',
  BND: '1.72',
  BOB: '8.95',
  BRL: '7.20',
  BSD: '1.29',
  BWP: '17.50',
  BYN: '4.23',
  BZD: '2.60',
  CAD: '1.78',
  CHF: '1.12',
  CLP: '1250',
  CNY: '9.35',
  COP: '5200',
  CRC: '660',
  CVE: '130',
  CZK: '29.50',
  DJF: '230',
  DKK: '8.78',
  DOP: '76',
  DZD: '174',
  EGP: '64',
  ETB: '145',
  EUR: '1.18',
  FJD: '2.90',
  FKP: '1',
  GBP: '1',
  GEL: '3.55',
  GHS: '20',
  GIP: '1',
  GMD: '95',
  GNF: '11100',
  GTQ: '10',
  GYD: '270',
  HKD: '10.10',
  HNL: '32',
  HRK: '8.90',
  HTG: '170',
  HUF: '470',
  IDR: '21000',
  ILS: '4.80',
  INR: '109',
  ISK: '176',
  JMD: '204',
  JPY: '191',
  KES: '168',
  KGS: '114',
  KHR: '5200',
  KMF: '580',
  KRW: '1800',
  KYD: '1.08',
  KZT: '650',
  LAK: '28400',
  LBP: '116000',
  LKR: '390',
  LRD: '260',
  LSL: '23.30',
  LTL: '4.08',
  MAD: '12.90',
  MDL: '23',
  MKD: '72.50',
  MNT: '4500',
  MOP: '10.40',
  MUR: '60',
  MVR: '20',
  MWK: '2250',
  MXN: '25',
  MYR: '5.70',
  MZN: '83',
  NAD: '23.30',
  NGN: '2100',
  NIO: '47.50',
  NOK: '13.70',
  NPR: '174',
  NZD: '2.15',
  PAB: '1.29',
  PEN: '4.80',
  PGK: '5.15',
  PHP: '75',
  PKR: '360',
  PLN: '5',
  PYG: '10200',
  QAR: '4.71',
  RON: '5.85',
  RSD: '138',
  RUB: '125',
  RWF: '1800',
  SAR: '4.86',
  SBD: '10.80',
  SCR: '18',
  SEK: '13.30',
  SGD: '1.72',
  SHP: '1',
  SLL: '29300',
  SOS: '740',
  SRD: '48',
  STD: '29000',
  SVC: '11.30',
  SYP: '16700',
  SZL: '23.30',
  THB: '43',
  TJS: '14',
  TOP: '3.10',
  TRY: '55',
  TTD: '8.80',
  TWD: '42',
  TZS: '3400',
  UAH: '54',
  UGX: '4750',
  USD: '1.29',
  UYU: '56',
  UZS: '16700',
  VES: '62',
  VND: '33000',
  VUV: '155',
  WST: '3.55',
  XAF: '775',
  XCD: '3.50',
  XOF: '775',
  XPF: '141',
  YER: '320',
  ZAR: '23.30',
  ZMK: '17000',
  ZWD: '470',
});

const BRAINTREE_CURRENCIES = Object.freeze(Object.keys(DEMO_GBP_RATES));

const DEMO_FX_METADATA = Object.freeze({
  baseCurrency: 'GBP',
  kind: 'fixed_demo',
  label: 'Fixed demo rates from GBP — not live FX',
  shortLabel: 'DEMO RATE · NOT LIVE FX',
  disclaimer: 'Illustrative fixed conversion rates for this sandbox demo; not live foreign-exchange quotes.',
});

function getDemoRate(currency) {
  const normalized = normalizeCurrencyCode(currency);
  const configured = Object.prototype.hasOwnProperty.call(DEMO_GBP_RATES, normalized);

  if (!configured) {
    throw new RangeError(`No fixed demo GBP rate is configured for ${normalized}`);
  }

  const rate = DEMO_GBP_RATES[normalized];
  const numericRate = Number(rate);

  if (!DECIMAL_PATTERN.test(rate) || !Number.isFinite(numericRate) || numericRate <= 0) {
    throw new TypeError(`${normalized} must have a positive finite demo GBP rate`);
  }

  return Object.freeze({
    baseCurrency: DEMO_FX_METADATA.baseCurrency,
    currency: normalized,
    rate,
    configured: true,
    usesFallback: false,
    kind: DEMO_FX_METADATA.kind,
    label: DEMO_FX_METADATA.label,
    disclaimer: DEMO_FX_METADATA.disclaimer,
  });
}

function validateDemoRatesForCurrencies(currencies, rates = DEMO_GBP_RATES) {
  if (!Array.isArray(currencies) || currencies.length === 0) {
    throw new TypeError('discovered currencies must be a non-empty array');
  }

  if (!rates || typeof rates !== 'object' || Array.isArray(rates)) {
    throw new TypeError('demo GBP rates must be an object');
  }

  const failures = [];

  for (const currency of currencies) {
    let normalized;
    try {
      normalized = normalizeCurrencyCode(currency);
    } catch {
      failures.push(`${String(currency)} is not a three-letter currency code`);
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(rates, normalized)) {
      failures.push(`${normalized} has no fixed demo GBP rate`);
      continue;
    }

    const text = amountText(rates[normalized]);
    const numericRate = Number(text);

    if (!DECIMAL_PATTERN.test(text) || !Number.isFinite(numericRate) || numericRate <= 0) {
      failures.push(`${normalized} must have a positive finite demo GBP rate`);
    }
  }

  if (failures.length > 0) {
    throw new TypeError(`Demo currency configuration is invalid: ${failures.join('; ')}`);
  }

  return true;
}

function convertGbpAmount(gbpAmount, targetCurrency) {
  const normalizedCurrency = normalizeCurrencyCode(targetCurrency);
  const decimalPlaces = getCurrencyDecimalPlaces(normalizedCurrency);
  const amount = parsePositiveDecimal(gbpAmount, 'GBP amount');
  const rateDetails = getDemoRate(normalizedCurrency);
  const rate = parsePositiveDecimal(rateDetails.rate, 'demo GBP rate');
  const targetFactor = 10n ** BigInt(decimalPlaces);
  const targetMinorUnits = divideRoundHalfUp(
    amount.numerator * rate.numerator * targetFactor,
    amount.denominator * rate.denominator
  );

  return formatMinorUnits(targetMinorUnits, decimalPlaces);
}

function stableCurrencyNumber(currency, variant) {
  const normalized = normalizeCurrencyCode(currency);
  const parsedVariant = Number.isSafeInteger(variant) ? variant : 0;
  const codeValue = [...normalized].reduce((total, character) => total + character.charCodeAt(0), 0);
  return Math.abs(codeValue + (parsedVariant * 37));
}

function getDemoAmount(currency, variant = 0) {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  const stableNumber = stableCurrencyNumber(normalizedCurrency, variant);
  const pennies = 1000 + (stableNumber % 800);
  const gbpCandidates = Array.from(
    { length: 7 },
    (_, scale) => formatMinorUnits(BigInt(pennies), 2 + scale)
  );

  for (const gbpCandidate of gbpCandidates) {
    const converted = convertGbpAmount(gbpCandidate, normalizedCurrency);
    if (validateCanonicalAmount(converted, normalizedCurrency).valid) {
      return converted;
    }
  }

  return getCurrencyDecimalPlaces(normalizedCurrency) === 0 ? '1' : '0.01';
}

function getVerificationAmount(currency, variant = 0) {
  const normalizedCurrency = normalizeCurrencyCode(currency);
  const stableNumber = stableCurrencyNumber(normalizedCurrency, variant + 101);

  // Keep live-verifier amounts in a deliberately narrow success band. Braintree
  // reserves otherwise ordinary-looking Sandbox amounts such as 10.40 and
  // 13.10 for dispute simulations, so converted demo prices are unsafe here.
  // Two-decimal currencies use 1.01-9.99; zero-decimal currencies use 101-999.
  const verificationUnits = BigInt(101 + (stableNumber % 899));
  return fromMinorUnits(verificationUnits, normalizedCurrency);
}

module.exports = {
  BRAINTREE_CURRENCIES,
  DEMO_FX_METADATA,
  DEMO_GBP_RATES,
  convertGbpAmount,
  getDemoAmount,
  getDemoRate,
  getVerificationAmount,
  validateDemoRatesForCurrencies,
};
