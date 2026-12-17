'use strict';

// Normalises one account's entry in the routing-policy file: its label, payment
// types, payment methods and 3D Secure setting. A bad field becomes a plain warning
// and is ignored, or falls back to a safe default. Used by prepare-policy.js.

const {
  DEFAULT_PAYMENT_METHODS,
  IMPLEMENTED_PAYMENT_METHODS,
  KNOWN_PAYMENT_METHODS,
  normalizePaymentMethod,
  sortPaymentMethods,
} = require('../payment-methods');
const { warning } = require('./policy');
const { ALLOWED_PAYMENT_TYPES } = require('./validate-catalog');
const {
  THREE_D_SECURE_REQUIRED,
  defaultThreeDSecurePolicy,
  normalizeThreeDSecurePolicy,
} = require('../three-d-secure');

// The page shows the plain message; the raw text (with account and gateway
// IDs) is kept in the API response only.
function plainWarning(code, message, technicalDetail = message) {
  return Object.freeze({ ...warning(code, message), technicalDetail });
}

function normalizeThreeDSecureOverlay(entry, merchantAccountId, currency, warnings) {
  if (entry.threeDSecurePolicy === undefined) {
    return defaultThreeDSecurePolicy(currency);
  }

  const policy = normalizeThreeDSecurePolicy(entry.threeDSecurePolicy);
  if (policy) return policy;

  warnings.push(
    plainWarning(
      'POLICY_3DS_POLICY_INVALID',
      'One account has an invalid bank check setting, so the bank check is required for it.',
      `The Card 3D Secure policy for ${merchantAccountId} is invalid; required authentication is active.`
    )
  );
  return THREE_D_SECURE_REQUIRED;
}

function labelFrom(entry) {
  return typeof entry.label === 'string' && entry.label.trim() !== ''
    ? entry.label.trim()
    : null;
}

// Fills normalized.paymentTypes. Returns false when the list is unusable or holds
// an unknown type, which rejects the whole entry.
function applyPaymentTypes(normalized, entry, merchantAccountId, warnings) {
  if (!Array.isArray(entry.paymentTypes)) {
    warnings.push(
      plainWarning(
        'POLICY_PAYMENT_TYPES_INVALID',
        'The payment types for one account are invalid, and they were ignored.',
        `The routing policy payment types for ${merchantAccountId} are invalid and were ignored.`
      )
    );
    return false;
  }

  for (const paymentType of entry.paymentTypes) {
    if (!ALLOWED_PAYMENT_TYPES.has(paymentType)) {
      warnings.push(
        plainWarning(
          'POLICY_PAYMENT_TYPE_UNSUPPORTED',
          'A routing rule uses a payment type this demo does not support, and it was ignored.',
          `The routing policy for ${merchantAccountId} contains unsupported payment type ${String(paymentType)} and was ignored.`
        )
      );
      return false;
    }
    if (!normalized.paymentTypes.includes(paymentType)) {
      normalized.paymentTypes.push(paymentType);
    }
  }
  return true;
}

// Adds the listed payment methods to the defaults. An unknown or unimplemented
// method is dropped with a warning and the rest are kept.
function applyPaymentMethods(normalized, entry, merchantAccountId, warnings) {
  if (entry.paymentMethods === undefined) return;
  if (!Array.isArray(entry.paymentMethods)) {
    warnings.push(
      plainWarning(
        'POLICY_PAYMENT_METHODS_INVALID',
        'The payment methods for one account are invalid, so it is available for cards only.',
        `The payment methods for ${merchantAccountId} are invalid; card-only availability is active.`
      )
    );
    return;
  }

  for (const rawMethod of entry.paymentMethods) {
    const paymentMethod = normalizePaymentMethod(rawMethod);
    if (!paymentMethod) {
      warnings.push(
        plainWarning(
          'POLICY_PAYMENT_METHOD_UNSUPPORTED',
          'A routing rule uses a payment method this demo does not support, and it was ignored.',
          `The routing policy for ${merchantAccountId} contains unsupported payment method ${String(rawMethod)} and it was ignored.`
        )
      );
      continue;
    }
    if (!IMPLEMENTED_PAYMENT_METHODS.has(paymentMethod)) {
      const knownMethod = KNOWN_PAYMENT_METHODS.has(paymentMethod)
        ? paymentMethod
        : String(rawMethod);
      warnings.push(
        plainWarning(
          'POLICY_PAYMENT_METHOD_NOT_IMPLEMENTED',
          'A payment method in the routing rules is not built into this demo, so it was ignored for that account.',
          `Payment method ${knownMethod} is not implemented by this demo and was ignored for ${merchantAccountId}.`
        )
      );
      continue;
    }
    normalized.paymentMethods.push(paymentMethod);
  }
  normalized.paymentMethods = sortPaymentMethods(normalized.paymentMethods);
}

// Returns the normalized entry, or null when the entry is unusable and ignored.
function normalizeOverlayEntry(entry, merchantAccountId, warnings, threeDSecurePolicy) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    warnings.push(
      plainWarning(
        'POLICY_ENTRY_INVALID',
        'A routing rule entry is invalid, and it was ignored.',
        `The routing policy entry for ${merchantAccountId} is invalid and was ignored.`
      )
    );
    return null;
  }

  const normalized = {
    label: labelFrom(entry),
    paymentTypes: [],
    paymentMethods: [...DEFAULT_PAYMENT_METHODS],
    threeDSecurePolicy,
  };

  if (!applyPaymentTypes(normalized, entry, merchantAccountId, warnings)) return null;
  applyPaymentMethods(normalized, entry, merchantAccountId, warnings);
  return normalized;
}

module.exports = {
  normalizeOverlayEntry,
  normalizeThreeDSecureOverlay,
  plainWarning,
};
