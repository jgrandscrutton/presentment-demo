'use strict';

// Input rules for POST /api/demo/recurring/start: the accepted fields, the checks
// that run before any route resolution or Braintree call, and the request summary
// that is stored and shown. Used by recurring/start.js.

const { ApiProblem } = require('../http');
const { redact } = require('../inspector/redact');
const { normalizeScenarioId } = require('../intent');
const { normalizeDeviceData } = require('../payments/device-data');
const {
  isSupportedPaymentMethod,
  resolvePaymentMethod,
} = require('../payments/payment-method-rules');
const { bodyObject } = require('../values');
const { RECURRING_MODELS } = require('./authority');

const START_FIELDS = new Set([
  'scenarioId',
  'currency',
  'paymentType',
  'amount',
  'transactionMode',
  'expectedOutcome',
  'recurringModel',
  'planId',
  'paymentMethod',
  'nonce',
  'deviceData',
]);

// The request summary that is stored, shown and returned. It never carries the
// nonce or device data.
function safeStartRequest(body, decision, amount, recurringModel, paymentMethod, plan) {
  return redact({
    scenarioId: normalizeScenarioId(body.scenarioId, null),
    currency: decision.intent.currency,
    paymentType: decision.intent.paymentType,
    amount,
    paymentMethod,
    transactionMode: 'submit_for_settlement',
    expectedOutcome: 'approved',
    recurringModel,
    ...(plan ? { planId: plan.id } : {}),
  });
}

function requirePaymentMethod(value) {
  const paymentMethod = resolvePaymentMethod(value);
  if (!isSupportedPaymentMethod(paymentMethod)) {
    throw new ApiProblem(
      400,
      'INVALID_PAYMENT_METHOD',
      'Choose a supported payment method.',
      { retrySafe: true }
    );
  }
  return paymentMethod;
}

// Refuses any field outside the start contract.
function requireKnownStartFields(body) {
  const unexpected = Object.keys(body).filter((field) => !START_FIELDS.has(field));
  if (unexpected.length > 0) {
    throw new ApiProblem(
      400,
      'INVALID_RECURRING_INPUT',
      'Only recurring intent, model, plan, amount, and a one-use payment nonce are accepted.',
      { retrySafe: true }
    );
  }
}

// The intent is fixed: recurring, settled, and on the approved Sandbox path.
function requireRecurringIntent(body) {
  if (String(body.paymentType || '').trim().toLowerCase().replace(/[-\s]+/g, '_') !== 'recurring') {
    throw new ApiProblem(400, 'RECURRING_ONLY', 'This endpoint only starts recurring payments.', {
      retrySafe: true,
    });
  }
  if (
    body.transactionMode !== undefined &&
    body.transactionMode !== 'submit_for_settlement'
  ) {
    throw new ApiProblem(
      400,
      'INVALID_TRANSACTION_MODE',
      'Recurring starts must submit for settlement.',
      { retrySafe: true }
    );
  }
  if (body.expectedOutcome !== undefined && body.expectedOutcome !== 'approved') {
    throw new ApiProblem(
      400,
      'INVALID_EXPECTED_OUTCOME',
      'Recurring starts use the approved Sandbox path.',
      { retrySafe: true }
    );
  }
}

function requireRecurringModel(body) {
  const recurringModel = typeof body.recurringModel === 'string'
    ? body.recurringModel.trim()
    : '';
  if (!RECURRING_MODELS.has(recurringModel)) {
    throw new ApiProblem(
      400,
      'INVALID_RECURRING_MODEL',
      'Choose merchant-managed recurring or Braintree Subscriptions.',
      { retrySafe: true }
    );
  }
  return recurringModel;
}

function requireNonce(body) {
  if (typeof body.nonce !== 'string' || body.nonce.trim() === '') {
    throw new ApiProblem(
      400,
      'PAYMENT_METHOD_REQUIRED',
      'Approve or tokenize the selected Sandbox payment method before starting recurring billing.',
      { retrySafe: true }
    );
  }
  return body.nonce.trim();
}

// Checks the request before any route resolution or Braintree call.
function parseStartInput(rawBody) {
  const body = bodyObject(rawBody);
  requireKnownStartFields(body);
  requireRecurringIntent(body);
  const recurringModel = requireRecurringModel(body);
  const paymentMethod = requirePaymentMethod(body.paymentMethod);
  // Device data goes to Braintree only. It stays out of safeStartRequest,
  // routeContext and every audit event.
  const deviceData = normalizeDeviceData(body.deviceData);
  return {
    body,
    recurringModel,
    paymentMethod,
    deviceData,
    nonce: requireNonce(body),
  };
}

module.exports = {
  parseStartInput,
  safeStartRequest,
};
