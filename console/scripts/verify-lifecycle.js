'use strict';

// Sandbox check of the transaction lifecycle on one routed currency: authorise, partial
// capture, settle and partial refund; authorise and void; and the expected processor
// decline and gateway rejection. Run it by hand with `npm run demo:verify:lifecycle`:
// it creates Sandbox transactions.

// Load .env before the console modules resolve their settings, but only when run
// as a script. Tests require this module, and must never read a developer's .env.
if (require.main === module) {
  require('dotenv').config({ path: require('node:path').join(__dirname, '..', '..', '.env'), quiet: true });
}

const { getGatewayClient } = require('../lib/braintree/gateway');
const {
  summarizeGatewayResult,
  verifyMerchantAccount,
} = require('../lib/braintree/result');
const { fromMinorUnits, toMinorUnits } = require('../lib/money/currency');
const { getSandboxOutcomeAmount } = require('../lib/money/sandbox-amounts');
const { getVerificationAmount } = require('../lib/money/demo-fx');
const { append } = require('../lib/events/store');
const { redact } = require('../lib/inspector/redact');
const { resolveRoute } = require('../lib/routing/resolve-route');
const { discoverRuntimeCatalog } = require('./sandbox-verifier-common');

let pendingGatewayMutation = null;

// Records a request that may reach Braintree before its outcome is audited. The
// identifiers are kept so that a failure can say what to check in the Control Panel.
async function requestGatewayMutation({ label, transactionId = null, reference = null }, operation) {
  pendingGatewayMutation = { label, transactionId, reference };
  const result = await operation();
  pendingGatewayMutation.transactionId =
    result?.transaction?.id ?? result?.id ?? transactionId;
  return result;
}

function markGatewayMutationAudited() {
  pendingGatewayMutation = null;
}

function describePendingGatewayMutation(pending = pendingGatewayMutation) {
  if (!pending) return null;
  const identity = pending.transactionId
    ? ` Transaction: ${pending.transactionId}.`
    : pending.reference
      ? ` Request reference: ${pending.reference}.`
      : '';
  return (
    `A ${pending.label} request may have reached Braintree without a complete local audit.${identity} ` +
    'Do not rerun this verifier until that request has been checked in the Sandbox Control Panel.'
  );
}

function getPendingGatewayMutation() {
  return pendingGatewayMutation ? { ...pendingGatewayMutation } : null;
}

function assertRoutedResult(result, decision, currency, label, { success = true } = {}) {
  if (typeof result?.success !== 'boolean' || result.success !== success) {
    throw new Error(
      `${label} returned success=${String(result?.success)}: ` +
      `${summarizeGatewayResult(result).message || 'no Braintree message'}`
    );
  }

  const verification = verifyMerchantAccount(
    result,
    decision.account.merchantAccountId
  );
  if (!verification.passed) {
    throw new Error(
      `${label} route mismatch: expected ${verification.expectedMerchantAccountId}, ` +
      `received ${verification.actualMerchantAccountId || 'no account ID'}`
    );
  }
  if (result?.transaction?.currencyIsoCode !== currency) {
    throw new Error(
      `${label} currency mismatch: expected ${currency}, ` +
      `received ${result?.transaction?.currencyIsoCode || 'no currency'}`
    );
  }

  return verification;
}

function appendGatewayEvent(event, transactionId) {
  try {
    return append(event);
  } catch (error) {
    throw new Error(
      `Braintree returned transaction ${transactionId || 'without an ID'}, but its ` +
      'Lifecycle-verification audit event could not be saved. Do not rerun this verifier until the event store is repaired.',
      { cause: error }
    );
  }
}

function appendTransaction({ scenarioId, decision, amount, result, outcome, transactionMode, expectedOutcome }) {
  const verification = verifyMerchantAccount(
    result,
    decision.account.merchantAccountId
  );
  return appendGatewayEvent({
    type: 'transaction',
    stage: 2,
    source: 'demo:verify:lifecycle',
    scenarioId,
    intent: decision.intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    responseMerchantAccountId: result?.transaction?.merchantAccountId ?? null,
    verified: verification.passed,
    paymentMethodType: result?.transaction?.paymentInstrumentType ?? 'credit_card',
    amount,
    currency: result?.transaction?.currencyIsoCode ?? decision.intent.currency,
    outcome,
    transactionStatus: result?.transaction?.status ?? null,
    transactionMode,
    expectedOutcome,
    braintreeId: result?.transaction?.id ?? null,
    response: summarizeGatewayResult(result),
    verification,
  }, result?.transaction?.id);
}

function appendAction({ root, action, decision, amount, result }) {
  const verification = verifyMerchantAccount(
    result,
    decision.account.merchantAccountId
  );
  return appendGatewayEvent({
    type: 'transaction_action',
    stage: 2,
    source: 'demo:verify:lifecycle',
    action,
    scenarioId: root.scenarioId,
    intent: decision.intent,
    resolvedMerchantAccountId: decision.account.merchantAccountId,
    responseMerchantAccountId: result?.transaction?.merchantAccountId ?? null,
    verified: verification.passed,
    paymentMethodType: result?.transaction?.paymentInstrumentType ?? 'credit_card',
    amount: amount ?? result?.transaction?.amount ?? null,
    currency: result?.transaction?.currencyIsoCode ?? decision.intent.currency,
    outcome: result?.success === true && verification.passed ? 'succeeded' : 'failed',
    transactionStatus: result?.transaction?.status ?? null,
    braintreeId: result?.transaction?.id ?? null,
    originalBraintreeId: root.braintreeId,
    relatedEventId: root.id,
    request: { action, ...(amount ? { amount } : {}) },
    response: summarizeGatewayResult(result),
    verification,
  }, result?.transaction?.id);
}

function lifecycleAmount(currency, variant) {
  const candidate = getVerificationAmount(currency, variant);
  const units = toMinorUnits(candidate, currency, { allowZero: false });
  return units > 1n ? candidate : fromMinorUnits(2n, currency);
}

// The route for one-time sales: the default account's currency first, then every other
// currency in catalogue order. Throws when no currency has an active one-time route.
function chooseOneTimeRoute(accounts) {
  const defaultAccount = accounts.find((account) => account.isDefault);
  const orderedCurrencies = [
    defaultAccount?.currency,
    ...new Set(accounts.map((account) => account.currency)),
  ].filter(Boolean);
  for (const currency of orderedCurrencies) {
    const candidate = resolveRoute({ currency, paymentType: 'one_time' }, accounts);
    if (candidate.matched) return candidate;
  }
  throw new Error('No active one-time route is available for lifecycle verification.');
}

// Creates an authorisation (not settled) on the routed account and checks the route.
async function requestAuthorization({ gateway, decision, amount, orderId, label, checkLabel }) {
  const result = await requestGatewayMutation({
    label,
    reference: orderId,
  }, () => gateway.createSale({
    merchantAccountId: decision.account.merchantAccountId,
    amount,
    paymentMethodNonce: 'fake-valid-nonce',
    orderId,
    submitForSettlement: false,
  }));
  assertRoutedResult(result, decision, decision.intent.currency, checkLabel);
  return result;
}

// Runs a lifecycle request on an existing transaction and checks the route.
async function requestLifecycleAction({ decision, label, checkLabel, transactionId, operation }) {
  const result = await requestGatewayMutation({ label, transactionId }, operation);
  assertRoutedResult(result, decision, decision.intent.currency, checkLabel);
  return result;
}

function recordAction(root, action, decision, result, amount) {
  appendAction({ root, action, decision, amount, result });
  markGatewayMutationAudited();
}

function recordAuthorization(scenarioId, decision, amount, result) {
  const root = appendTransaction({
    scenarioId,
    decision,
    amount,
    result,
    outcome: 'authorized',
    transactionMode: 'authorize_only',
    expectedOutcome: 'approved',
  });
  markGatewayMutationAudited();
  return root;
}

// Partially captures the authorisation, then settles it. Each request is audited before
// the next one is sent.
async function captureAndSettle(gateway, decision, root, transactionId, captureAmount) {
  const merchantAccountId = decision.account.merchantAccountId;
  const captureResult = await requestLifecycleAction({
    decision,
    label: 'partial capture',
    checkLabel: 'Partial capture',
    transactionId,
    operation: () => gateway.captureTransaction({
      merchantAccountId,
      transactionId,
      amount: captureAmount,
    }),
  });
  recordAction(root, 'capture', decision, captureResult, captureAmount);

  const settleResult = await requestLifecycleAction({
    decision,
    label: 'Sandbox settlement',
    checkLabel: 'Sandbox settlement',
    transactionId,
    operation: () => gateway.settleTransaction({
      merchantAccountId,
      transactionId,
    }),
  });
  recordAction(root, 'settle', decision, settleResult);
}

// Authorise, partially capture, settle, then partially refund the captured amount.
async function verifyAuthorizationLifecycle(gateway, decision, runId) {
  const currency = decision.intent.currency;
  const merchantAccountId = decision.account.merchantAccountId;
  const amount = lifecycleAmount(currency, 220);
  const orderId = `routing-demo-lifecycle-authorize-${runId}`;
  const authorizedResult = await requestAuthorization({
    gateway,
    decision,
    amount,
    orderId,
    label: 'authorization',
    checkLabel: 'Authorization',
  });
  if (authorizedResult.transaction.status !== 'authorized') {
    throw new Error(`Authorization returned unexpected status ${authorizedResult.transaction.status}`);
  }
  const transactionId = authorizedResult.transaction.id;
  const root = recordAuthorization(
    `verify-${currency.toLowerCase()}-authorize-only`,
    decision,
    amount,
    authorizedResult
  );

  const captureAmount = partialCaptureAmount(amount, currency);
  await captureAndSettle(gateway, decision, root, transactionId, captureAmount);

  const refundAmount = partialRefundAmount(captureAmount, currency);
  const refundResult = await requestLifecycleAction({
    decision,
    label: 'partial refund',
    checkLabel: 'Partial refund',
    transactionId,
    operation: () => gateway.refundTransaction({
      merchantAccountId,
      transactionId,
      amount: refundAmount,
    }),
  });
  recordAction(root, 'refund', decision, refundResult, refundAmount);

  return {
    scenario: 'authorize → partial capture → settle → partial refund',
    transactionId,
    merchantAccountId,
    currency,
    result: 'verified',
  };
}

function partialCaptureAmount(authorizedAmount, currency) {
  const authorizedUnits = toMinorUnits(authorizedAmount, currency, { allowZero: false });
  return fromMinorUnits(authorizedUnits / 2n, currency);
}

function partialRefundAmount(captureAmount, currency) {
  const captureUnits = toMinorUnits(captureAmount, currency, { allowZero: false });
  const refundUnits = captureUnits > 1n ? captureUnits / 2n : captureUnits;
  return fromMinorUnits(refundUnits, currency);
}

// Authorise, then void the authorisation.
async function verifyAuthorizeAndVoid(gateway, decision, runId) {
  const currency = decision.intent.currency;
  const merchantAccountId = decision.account.merchantAccountId;
  const amount = lifecycleAmount(currency, 320);
  const orderId = `routing-demo-lifecycle-void-${runId}`;
  const authorization = await requestAuthorization({
    gateway,
    decision,
    amount,
    orderId,
    label: 'void-path authorization',
    checkLabel: 'Void authorization',
  });
  const transactionId = authorization.transaction.id;
  const root = recordAuthorization(
    `verify-${currency.toLowerCase()}-void`,
    decision,
    amount,
    authorization
  );

  const voidResult = await requestLifecycleAction({
    decision,
    label: 'void',
    checkLabel: 'Void',
    transactionId,
    operation: () => gateway.voidTransaction({
      merchantAccountId,
      transactionId,
    }),
  });
  recordAction(root, 'void', decision, voidResult);

  return {
    scenario: 'authorize → void',
    transactionId,
    merchantAccountId,
    currency,
    result: 'verified',
  };
}

// Submits a sale that Braintree must refuse in the expected way, and checks the outcome.
async function verifyExpectedOutcome(gateway, decision, runId, expectedOutcome) {
  const currency = decision.intent.currency;
  const merchantAccountId = decision.account.merchantAccountId;
  const amount = getSandboxOutcomeAmount(currency, expectedOutcome);
  const orderId = `routing-demo-lifecycle-${expectedOutcome}-${runId}`;
  const result = await requestGatewayMutation({
    label: expectedOutcome.replace('_', ' '),
    reference: orderId,
  }, () => gateway.createSale({
    merchantAccountId,
    amount,
    paymentMethodNonce: 'fake-valid-nonce',
    orderId,
    submitForSettlement: true,
  }));
  assertRoutedResult(result, decision, currency, expectedOutcome, { success: false });
  const actualOutcome = result.transaction.gatewayRejectionReason
    ? 'gateway_rejected'
    : result.transaction.status;
  if (actualOutcome !== expectedOutcome) {
    throw new Error(`${expectedOutcome} returned unexpected outcome ${actualOutcome}`);
  }
  appendTransaction({
    scenarioId: `verify-${currency.toLowerCase()}-${expectedOutcome}`,
    decision,
    amount,
    result,
    outcome: `expected_${expectedOutcome}`,
    transactionMode: 'submit_for_settlement',
    expectedOutcome,
  });
  markGatewayMutationAudited();

  return {
    scenario: expectedOutcome,
    transactionId: result.transaction.id,
    merchantAccountId,
    currency,
    result: 'observed as expected',
  };
}

async function verifyStage2Sandbox() {
  const { catalogService } = await discoverRuntimeCatalog();
  const decision = chooseOneTimeRoute(catalogService.getMerchantAccounts());

  const gateway = getGatewayClient();
  const runId = Date.now();
  const rows = [
    await verifyAuthorizationLifecycle(gateway, decision, runId),
    await verifyAuthorizeAndVoid(gateway, decision, runId),
  ];
  for (const expectedOutcome of ['processor_declined', 'gateway_rejected']) {
    rows.push(await verifyExpectedOutcome(gateway, decision, runId, expectedOutcome));
  }

  console.table(rows);
  console.log(
    'Lifecycle Sandbox verification passed: lifecycle actions, route preservation, and expected declines were observed.'
  );
}

function reportVerificationFailure(error) {
  const safeError = redact(error);
  console.error(
    `Lifecycle Sandbox verification failed (${safeError.name || 'Error'}): ` +
    `${safeError.message || 'Unknown error'}`
  );
  const pendingWarning = describePendingGatewayMutation();
  if (pendingWarning) console.error(pendingWarning);
  process.exitCode = 1;
}

if (require.main === module) {
  verifyStage2Sandbox().catch(reportVerificationFailure);
}

module.exports = {
  assertRoutedResult,
  describePendingGatewayMutation,
  getPendingGatewayMutation,
  markGatewayMutationAudited,
  requestGatewayMutation,
};
