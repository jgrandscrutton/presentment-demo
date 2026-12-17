'use strict';

// 3D Secure policy and evidence rules for card payments. Each account carries a
// policy (optional or required); verifyThreeDSecure turns the Braintree
// 3DS evidence into a pass or fail that the payment routes enforce.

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

// The 3DS fields persisted on every card audit event. The fields are always
// present, so a reader can tell "not checked" from "field missing". The policy
// falls back to the account policy when no verification exists.
function threeDSecureAuditFields(verification, fallbackPolicy = null) {
  return {
    threeDSecurePolicy: verification?.policy ?? fallbackPolicy,
    threeDSecureStatus: verification?.status ?? null,
    liabilityShiftPossible: verification?.liabilityShiftPossible ?? null,
    liabilityShifted: verification?.liabilityShifted ?? null,
    threeDSecureEvidenceScope: verification?.evidenceScope ?? null,
    transactionThreeDSecureAuthenticated: verification?.transactionAuthenticated ?? null,
  };
}

// The sentence the console shows for a 3D Secure result. Each branch names the
// policy, whether the check ran, and whether liability moved to the bank.
function explanationFor({ required, passed, performed, threeDSecureInfo }) {
  const liabilityShifted = threeDSecureInfo?.liabilityShifted === true;
  if (required && passed) {
    return 'Braintree confirmed the required bank check and a liability shift for fraud chargebacks.';
  }
  if (required && !performed) {
    return 'The selected route requires 3D Secure, but the card nonce has no authentication evidence.';
  }
  if (required) {
    return 'The selected route requires a successful bank check that moves liability for fraud chargebacks, but the check did not complete.';
  }
  if (performed && liabilityShifted) {
    return 'The optional bank check was completed, and liability for fraud chargebacks moved to the bank.';
  }
  if (performed) {
    return 'The optional bank check was attempted, and liability for fraud chargebacks did not move to the bank.';
  }
  return 'The bank check is optional on this route and was not run.';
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

  const threeDSecureInfo = extractThreeDSecureInfo(source);
  const required = normalizedPolicy === THREE_D_SECURE_REQUIRED;
  const performed = Boolean(threeDSecureInfo?.status);
  const passed = !required || Boolean(
    performed && threeDSecureInfo.liabilityShifted === true
  );

  const explanation = explanationFor({ required, passed, performed, threeDSecureInfo });

  return Object.freeze({
    passed,
    applicable: true,
    required,
    performed,
    policy: normalizedPolicy,
    status: threeDSecureInfo?.status ?? null,
    liabilityShiftPossible: threeDSecureInfo?.liabilityShiftPossible ?? null,
    liabilityShifted: threeDSecureInfo?.liabilityShifted ?? null,
    explanation,
  });
}

module.exports = {
  THREE_D_SECURE_OPTIONAL,
  THREE_D_SECURE_POLICIES,
  THREE_D_SECURE_REQUIRED,
  defaultThreeDSecurePolicy,
  extractThreeDSecureInfo,
  normalizeThreeDSecurePolicy,
  threeDSecureAuditFields,
  verifyThreeDSecure,
};
