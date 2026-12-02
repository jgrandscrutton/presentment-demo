'use strict';

const THREE_D_SECURE_OPTIONAL = 'optional';
const THREE_D_SECURE_REQUIRED = 'required';
const THREE_D_SECURE_POLICIES = new Set([
  THREE_D_SECURE_OPTIONAL,
  THREE_D_SECURE_REQUIRED,
]);

function normalizeThreeDSecurePolicy(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return THREE_D_SECURE_POLICIES.has(normalized) ? normalized : null;
}

function defaultThreeDSecurePolicy(currency) {
  return typeof currency === 'string' && currency.trim().toUpperCase() === 'EUR'
    ? THREE_D_SECURE_REQUIRED
    : THREE_D_SECURE_OPTIONAL;
}

function normalizeStatus(value) {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim().toLowerCase()
    : null;
}

function extractThreeDSecureInfo(source) {
  const candidate = source?.threeDSecureInfo &&
    typeof source.threeDSecureInfo === 'object' &&
    !Array.isArray(source.threeDSecureInfo)
    ? source.threeDSecureInfo
    : source && typeof source === 'object' && !Array.isArray(source) && (
      Object.hasOwn(source, 'status') ||
      Object.hasOwn(source, 'liabilityShiftPossible') ||
      Object.hasOwn(source, 'liabilityShifted')
    )
      ? source
      : null;

  if (!candidate) return null;

  return Object.freeze({
    status: normalizeStatus(candidate.status),
    liabilityShiftPossible:
      typeof candidate.liabilityShiftPossible === 'boolean'
        ? candidate.liabilityShiftPossible
        : null,
    liabilityShifted:
      typeof candidate.liabilityShifted === 'boolean'
        ? candidate.liabilityShifted
        : null,
  });
}

function verifyThreeDSecure({ source, policy, paymentMethod } = {}) {
  const normalizedPolicy = normalizeThreeDSecurePolicy(policy);
  if (!normalizedPolicy) {
    throw new TypeError('A valid 3D Secure policy is required');
  }

  if (paymentMethod !== 'card') {
    return Object.freeze({
      passed: true,
      applicable: false,
      required: false,
      performed: false,
      policy: normalizedPolicy,
      status: null,
      liabilityShiftPossible: null,
      liabilityShifted: null,
      explanation: 'Card 3D Secure does not apply to this payment method.',
    });
  }

  const info = extractThreeDSecureInfo(source);
  const required = normalizedPolicy === THREE_D_SECURE_REQUIRED;
  const performed = Boolean(info?.status);
  const passed = !required || Boolean(
    performed && info.liabilityShifted === true
  );

  let explanation;
  if (required && passed) {
    explanation = 'Braintree confirmed the required bank check and a liability shift for fraud chargebacks.';
  } else if (required && !performed) {
    explanation = 'The selected route requires 3D Secure, but the card nonce has no authentication evidence.';
  } else if (required) {
    explanation = 'The selected route requires a successful bank check that moves liability for fraud chargebacks, but the check did not complete.';
  } else if (performed && info.liabilityShifted === true) {
    explanation = 'The optional bank check was completed, and liability for fraud chargebacks moved to the bank.';
  } else if (performed) {
    explanation = 'The optional bank check was attempted, and liability for fraud chargebacks did not move to the bank.';
  } else {
    explanation = 'The bank check is optional on this route and was not run.';
  }

  return Object.freeze({
    passed,
    applicable: true,
    required,
    performed,
    policy: normalizedPolicy,
    status: info?.status ?? null,
    liabilityShiftPossible: info?.liabilityShiftPossible ?? null,
    liabilityShifted: info?.liabilityShifted ?? null,
    explanation,
  });
}

// Low-value exemption requests are offered only where the documented limit is
// known. The issuer may still decline the request and ask for a challenge.
const LOW_VALUE_EXEMPTION_LIMITS = Object.freeze({
  EUR: '30.00',
});

function lowValueExemptionLimitFor(currency) {
  return Object.hasOwn(LOW_VALUE_EXEMPTION_LIMITS, currency)
    ? LOW_VALUE_EXEMPTION_LIMITS[currency]
    : null;
}

module.exports = {
  LOW_VALUE_EXEMPTION_LIMITS,
  THREE_D_SECURE_OPTIONAL,
  THREE_D_SECURE_POLICIES,
  THREE_D_SECURE_REQUIRED,
  defaultThreeDSecurePolicy,
  extractThreeDSecureInfo,
  lowValueExemptionLimitFor,
  normalizeThreeDSecurePolicy,
  verifyThreeDSecure,
};
