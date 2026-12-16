'use strict';

// Turns the request body of a payment or recurring start into a checked intent:
// currency, payment type, amount, scenario, payment method and expected outcome.
// Anything unrecognised falls back to a safe default or is refused. Used by the
// console payment and recurring code.

const { buildDemoScenarios } = require('./demo/scenarios');
const { validateCanonicalAmount } = require('./money/currency');
const { ApiProblem } = require('./http');
const { redact } = require('./inspector/redact');
const { PAYMENT_TYPES } = require('./payments/payment-types');
const { resolvePaymentMethod } = require('./payments/payment-method-rules');
const { resolveRoute } = require('./routing/resolve-route');

const ALLOWED_PAYMENT_TYPES = new Set(PAYMENT_TYPES);
const ALLOWED_TRANSACTION_MODES = new Set([
  'submit_for_settlement',
  'authorize_only',
]);
const ALLOWED_EXPECTED_OUTCOMES = new Set([
  'approved',
  'processor_declined',
  'gateway_rejected',
]);
const RECURRING_SCENARIO_PATTERN = /^[a-z0-9_-]{1,80}$/;

function normalizeDemoChoice(value, allowed, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string') return null;

  const normalized = value.trim().toLowerCase();
  return allowed.has(normalized) ? normalized : null;
}

function normalizeTransactionMode(value) {
  return normalizeDemoChoice(value, ALLOWED_TRANSACTION_MODES, 'submit_for_settlement');
}

function normalizeExpectedOutcome(value) {
  return normalizeDemoChoice(value, ALLOWED_EXPECTED_OUTCOMES, 'approved');
}

// Scenario IDs offered by the current catalog. A throwing catalog offers none,
// so every requested ID then normalises to 'manual'.
function scenarioIdsFor(accounts) {
  try {
    return new Set(buildDemoScenarios(accounts).map((scenario) => scenario.id));
  } catch {
    return new Set();
  }
}

// `knownIds` is a Set from scenarioIdsFor (catalog mode), or null for the
// recurring pattern mode. Both return 'manual' for anything unrecognised.
function normalizeScenarioId(value, knownIds) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (knownIds === null) {
    return RECURRING_SCENARIO_PATTERN.test(normalized) ? normalized : 'manual';
  }
  if (normalized === 'manual') return normalized;
  return knownIds.has(normalized) ? normalized : 'manual';
}

// Browser-facing route decision. Only the matched flag, a validated intent,
// the account, the reason and the trace are exposed.
function publicDecision(decision) {
  return {
    matched: decision.matched === true,
    intent: {
      currency: /^[A-Z]{3}$/.test(decision.intent?.currency || '')
        ? decision.intent.currency
        : null,
      paymentType: ALLOWED_PAYMENT_TYPES.has(decision.intent?.paymentType)
        ? decision.intent.paymentType
        : null,
    },
    account: decision.account || null,
    reason: decision.reason,
    // Raw routing text, kept in the API response for diagnosis.
    technicalReason: decision.technicalReason ?? decision.reason,
    trace: Array.isArray(decision.trace) ? decision.trace : [],
  };
}

// Recurring amount: canonical validation, with the validator's own code and
// message when it refuses the value.
function normalizeCanonicalAmount(value, currency) {
  let validation;
  try {
    validation = validateCanonicalAmount(value, currency);
  } catch {
    validation = null;
  }
  if (!validation?.valid) {
    throw new ApiProblem(
      400,
      validation?.code || 'INVALID_AMOUNT',
      validation?.message || 'Enter a valid amount for the selected currency.',
      { retrySafe: true }
    );
  }
  return validation.amount;
}

function resolveBodyRoute(body, accounts) {
  return resolveRoute(
    { currency: body?.currency, paymentType: body?.paymentType },
    accounts
  );
}

function buildSafeRequest(body, decision, amount, scenarioIds) {
  const intent = publicDecision(decision).intent;
  return redact({
    scenarioId: normalizeScenarioId(body?.scenarioId, scenarioIds),
    currency: intent.currency,
    paymentType: intent.paymentType,
    ...(amount ? { amount } : {}),
    paymentMethod: resolvePaymentMethod(body?.paymentMethod, { blankIsDefault: true }),
    transactionMode: normalizeTransactionMode(body?.transactionMode),
    expectedOutcome: normalizeExpectedOutcome(body?.expectedOutcome),
  });
}

// Gateway-facing order reference. `scenarioId` must already be normalised.
function buildOrderId(prefix, scenarioId, now, generateId) {
  return `${prefix}-${scenarioId}-${now()}-${generateId()}`
    .replace(/[^A-Za-z0-9_-]/g, '-')
    .slice(0, 255);
}

module.exports = {
  ALLOWED_PAYMENT_TYPES,
  buildOrderId,
  buildSafeRequest,
  normalizeCanonicalAmount,
  normalizeExpectedOutcome,
  normalizeScenarioId,
  publicDecision,
  resolveBodyRoute,
  scenarioIdsFor,
};
