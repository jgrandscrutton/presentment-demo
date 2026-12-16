'use strict';

// Normalises the Braintree Data Collector string that a browser sends with a
// payment. Used by one-time-payment and the recurring start and billing.

const { ApiProblem } = require('../http');

// Internal sanity bound for the Braintree Data Collector string. It is not a
// Braintree limit. The value is forwarded to Braintree and never persisted,
// logged or echoed back, so this check only refuses malformed or oversized input.
const DEVICE_DATA_MAX_LENGTH = 10000;

// Returns the trimmed device data, or null when the browser sent none. Any
// refusal carries a generic message so the value never appears in an error.
function normalizeDeviceData(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new ApiProblem(
      400,
      'INVALID_DEVICE_DATA',
      'Device data must be the text returned by the Braintree data collector.',
      { retrySafe: true }
    );
  }

  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (trimmed.length > DEVICE_DATA_MAX_LENGTH) {
    throw new ApiProblem(
      400,
      'INVALID_DEVICE_DATA',
      'Device data is too long. Refresh the page and try again.',
      { retrySafe: true }
    );
  }

  return trimmed;
}

module.exports = {
  DEVICE_DATA_MAX_LENGTH,
  normalizeDeviceData,
};
