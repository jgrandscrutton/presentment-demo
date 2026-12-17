'use strict';

// Helpers around the vault step of a recurring start: nonce inspection before any
// vault call, the vault customer ID, the payment-method token a subscription needs,
// and the 3D Secure refusal. The vault call itself stays in recurring/start.js.

const crypto = require('node:crypto');

const { appendThreeDSecureBlockedEvent } = require('../audit/route');
const { recordAuditEvent } = require('../audit/record-audit');
const { ApiProblem } = require('../http');
const { publicDecision } = require('../intent');
const { inspectNonceMethod } = require('../payments/nonce');

// Inspects the one-use nonce and proves its method before any vault call.
function inspectStartNonce(client, nonce, expectedPaymentMethod) {
  return inspectNonceMethod({
    inspect: () => client.inspectPaymentMethodNonce({ paymentMethodNonce: nonce }),
    expectedPaymentMethod,
    onInspectionError: () => new ApiProblem(
      502,
      'PAYMENT_METHOD_INSPECTION_FAILED',
      'Braintree could not inspect the one-use payment method. No vault operation was requested.',
      { retrySafe: true }
    ),
    onUnverified: () => new ApiProblem(
      422,
      'PAYMENT_METHOD_TYPE_UNVERIFIED',
      'Braintree did not return unambiguous payment-method metadata. No vault operation was requested.',
      { retrySafe: true }
    ),
    onMismatch: () => new ApiProblem(
      422,
      'PAYMENT_METHOD_MISMATCH',
      'The tokenized payment method does not match the selected payment method. No vault operation was requested.',
      { retrySafe: true }
    ),
  });
}

function makeCustomerId(now, generateId) {
  const random = String(generateId()).replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
  const timestamp = Number(now()).toString(36).replace(/[^A-Za-z0-9]/g, '');
  return `demo-${timestamp}-${random || crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`
    .slice(0, 36);
}

function extractPaymentMethodToken(vaultResult) {
  const customer = vaultResult?.customer;
  const candidates = [
    vaultResult?.paymentMethod,
    vaultResult?.creditCard,
    vaultResult?.paypalAccount,
    ...(Array.isArray(customer?.creditCards) ? customer.creditCards : []),
    ...(Array.isArray(customer?.paypalAccounts) ? customer.paypalAccounts : []),
    ...(Array.isArray(customer?.paymentMethods) ? customer.paymentMethods : []),
  ].filter((candidate) => candidate && typeof candidate === 'object');
  const selected = candidates.find(
    (candidate) => candidate.default === true &&
      typeof candidate.token === 'string' && candidate.token.trim() !== ''
  ) || candidates.find(
    (candidate) => typeof candidate.token === 'string' && candidate.token.trim() !== ''
  );
  return selected?.token?.trim() || null;
}

// Refuses a start whose 3D Secure evidence is missing or failed. The attempt is
// recorded first, so the block is visible in the log.
function refuseBlockedThreeDSecure(store, logger, routeContext, threeDSecureVerification) {
  const missingAuthentication = !threeDSecureVerification.performed;
  const { auditEventId, audit } = recordAuditEvent(
    logger,
    '3D Secure audit persistence error:',
    () => appendThreeDSecureBlockedEvent(store, {
      endpoint: 'recurring/start',
      scenarioId: routeContext.scenarioId,
      decision: routeContext.decision,
      paymentMethod: routeContext.paymentMethod,
      amount: routeContext.amount,
      request: routeContext.safeRequest,
      verification: threeDSecureVerification,
      recurringModel: routeContext.recurringModel,
      planId: routeContext.plan?.id ?? null,
    }),
    'The vault remained blocked, but its 3D Secure audit event could not be saved.'
  );
  throw new ApiProblem(
    422,
    missingAuthentication
      ? 'THREE_D_SECURE_REQUIRED'
      : 'THREE_D_SECURE_AUTHENTICATION_FAILED',
    missingAuthentication
      ? 'This account requires a bank check (3D Secure) before saving the card. Complete the check, then try again. Nothing was saved.'
      : 'The bank check did not move fraud chargeback liability to the bank, which this account requires. Nothing was saved.',
    {
      request: routeContext.safeRequest,
      route: publicDecision(routeContext.decision),
      threeDSecureVerification,
      auditEventId,
      audit,
      retrySafe: true,
    }
  );
}

module.exports = {
  extractPaymentMethodToken,
  inspectStartNonce,
  makeCustomerId,
  refuseBlockedThreeDSecure,
};
