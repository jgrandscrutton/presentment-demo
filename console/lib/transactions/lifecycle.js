'use strict';

const { ApiProblem, normalizeStatus } = require('../http');
const {
  buildSandboxTransactionUrl,
  summarizeGatewayResult,
  summarizeTransaction,
} = require('../braintree/result');
const { subtractAmounts, validateActionAmount } = require('./money');
const { requireRootContext } = require('./authority');

const ACTIONS = new Set(['capture', 'void', 'settle', 'refund']);
const CAPTURE_STATUSES = new Set(['authorized']);
const VOID_STATUSES = new Set([
  'authorized',
  'submitted_for_settlement',
  'settlement_pending',
]);
const SETTLE_STATUSES = new Set(['submitted_for_settlement']);
const REFUND_STATUSES = new Set(['settling', 'settled']);

function transactionFrom(value) {
  if (value?.transaction && typeof value.transaction === 'object') {
    return value.transaction;
  }
  return value && typeof value === 'object' ? value : null;
}

function normalizeGatewayResult(value) {
  if (value && typeof value.success === 'boolean') return value;
  const transaction = transactionFrom(value);
  return {
    success: Boolean(transaction?.id),
    transaction,
    message: transaction?.id ? null : 'Braintree did not return a transaction.',
  };
}

// Live-transaction check: the gateway must return the transaction on the
// same merchant account and currency as the trusted root.
function assertLiveRoute(transaction, context, label = 'transaction') {
  if (!transaction || typeof transaction !== 'object') {
    throw new ApiProblem(
      502,
      'BRAINTREE_RESPONSE_INVALID',
      `Braintree did not return the ${label}. Do not retry an action until the Sandbox Control Panel has been checked.`
    );
  }

  const actualMerchantAccountId = transaction.merchantAccountId ?? null;
  const actualCurrency = transaction.currencyIsoCode ?? null;
  if (
    actualMerchantAccountId !== context.merchantAccountId ||
    actualCurrency !== context.currency
  ) {
    throw new ApiProblem(
      502,
      'ROUTE_VERIFICATION_FAILED',
      `The live ${label} does not match the original merchant account and currency. No further action was requested.`,
      {
        verification: {
          passed: false,
          expectedMerchantAccountId: context.merchantAccountId,
          actualMerchantAccountId,
          expectedCurrency: context.currency,
          actualCurrency,
        },
      }
    );
  }
  return transaction;
}

async function findLiveTransaction(gateway, context, transactionId = context.transactionId) {
  const found = await gateway.findTransaction({
    merchantAccountId: context.merchantAccountId,
    transactionId,
  });
  return assertLiveRoute(transactionFrom(found), context, 'transaction');
}

async function refundableBalance(gateway, context, transaction) {
  const refundIds = Array.isArray(transaction.refundIds)
    ? [...new Set(transaction.refundIds.filter((id) => typeof id === 'string' && id.trim()))]
    : [];
  const refundAmounts = [];

  for (const refundId of refundIds) {
    const refund = await findLiveTransaction(gateway, context, refundId.trim());
    refundAmounts.push(refund.amount);
  }

  return {
    ...subtractAmounts(transaction.amount, refundAmounts, context.currency),
    refundCount: refundAmounts.length,
  };
}

async function buildActionState(gateway, context, transaction) {
  const status = normalizeStatus(transaction.status);
  let refundable = null;
  let refundReason = 'Refunds require a settling or settled transaction.';

  if (REFUND_STATUSES.has(status)) {
    refundable = await refundableBalance(gateway, context, transaction);
    refundReason = refundable.units > 0n
      ? null
      : 'The transaction has already been fully refunded.';
  }

  return {
    status,
    capture: {
      allowed: CAPTURE_STATUSES.has(status),
      maximumAmount: CAPTURE_STATUSES.has(status) ? transaction.amount : null,
      reason: CAPTURE_STATUSES.has(status)
        ? null
        : 'Capture requires an authorized transaction.',
    },
    void: {
      allowed: VOID_STATUSES.has(status),
      reason: VOID_STATUSES.has(status)
        ? null
        : 'Void is unavailable in the current transaction state.',
    },
    settle: {
      allowed: SETTLE_STATUSES.has(status),
      reason: SETTLE_STATUSES.has(status)
        ? null
        : 'Sandbox settlement requires a submitted-for-settlement transaction.',
    },
    refund: {
      allowed: Boolean(refundable && refundable.units > 0n),
      maximumAmount: refundable?.amount ?? null,
      refundCount: refundable?.refundCount ?? 0,
      reason: refundReason,
    },
  };
}

function actionVerification(transaction, context) {
  return {
    passed:
      transaction?.merchantAccountId === context.merchantAccountId &&
      transaction?.currencyIsoCode === context.currency,
    expectedMerchantAccountId: context.merchantAccountId,
    actualMerchantAccountId: transaction?.merchantAccountId ?? null,
    expectedCurrency: context.currency,
    actualCurrency: transaction?.currencyIsoCode ?? null,
  };
}

function appendActionEvent(store, context, action, amount, result, verification, outcome) {
  const transaction = result?.transaction ?? null;
  return store.append({
    type: 'transaction_action',
    stage: 2,
    action,
    endpoint: `transactions/actions/${action}`,
    scenarioId: context.root.scenarioId,
    intent: context.root.intent,
    resolvedMerchantAccountId: context.merchantAccountId,
    responseMerchantAccountId: transaction?.merchantAccountId ?? null,
    verified: verification?.passed === true,
    paymentMethodType:
      transaction?.paymentInstrumentType ?? context.root.paymentMethodType ?? null,
    amount: amount ?? transaction?.amount ?? context.root.amount,
    currency: transaction?.currencyIsoCode ?? context.currency,
    outcome,
    transactionStatus: transaction?.status ?? null,
    braintreeId: transaction?.id ?? null,
    relatedEventId: context.root.id,
    originalBraintreeId: context.transactionId,
    request: { action, ...(amount ? { amount } : {}) },
    response: summarizeGatewayResult(result),
    verification,
  });
}

// Read-only status for a transaction root. Errors propagate as ApiProblem
// (or the raw error, which the route maps to the fallback).
async function getTransactionStatus({ gateway, catalog, store, merchantId, logger, eventId }) {
  try {
    const context = requireRootContext(eventId, catalog(), store);
    const transaction = await findLiveTransaction(gateway(), context);
    const actions = await buildActionState(gateway(), context, transaction);
    return {
      success: true,
      eventId: context.root.id,
      transaction: summarizeTransaction(transaction),
      actions,
      controlPanelUrl: buildSandboxTransactionUrl(
        context.gatewayMerchantId || merchantId,
        context.transactionId
      ),
    };
  } catch (error) {
    if (!(error instanceof ApiProblem)) {
      logger.error('Transaction status error:', error?.name ?? 'Error');
    }
    throw error;
  }
}

// Runs one capture, void, settle or refund from a trusted root. Returns the
// success payload. Every failure is thrown: ApiProblem for mapped outcomes,
// or the raw error for the route fallback.
async function runTransactionAction({
  gateway,
  catalog,
  store,
  merchantId,
  logger,
  eventId,
  rawAction,
  body,
}) {
  let context;
  let action;
  let operationAmount;
  let operationRequested = false;
  try {
    action = typeof rawAction === 'string' ? rawAction.trim().toLowerCase() : '';
    if (!ACTIONS.has(action)) {
      throw new ApiProblem(404, 'ACTION_NOT_FOUND', 'Choose capture, void, settle, or refund.');
    }
    const unexpectedFields = Object.keys(body).filter((key) => key !== 'amount');
    if (unexpectedFields.length > 0) {
      throw new ApiProblem(
        400,
        'UNEXPECTED_ACTION_INPUT',
        'The server accepts only an optional amount; transaction and account identifiers come from the audit event.'
      );
    }

    context = requireRootContext(eventId, catalog(), store);
    const client = gateway();
    // This refresh is deliberately inside the POST handler and immediately
    // precedes the state check for every operation.
    const liveTransaction = await findLiveTransaction(client, context);
    const actions = await buildActionState(client, context, liveTransaction);
    const selectedState = actions[action];
    if (!selectedState?.allowed) {
      throw new ApiProblem(
        409,
        'ACTION_NOT_ALLOWED',
        selectedState?.reason || 'That action is unavailable in the current transaction state.',
        { transaction: summarizeTransaction(liveTransaction), actions }
      );
    }

    const suppliedAmount = body.amount == null ? '' : String(body.amount).trim();
    if (suppliedAmount) {
      if (!['capture', 'refund'].includes(action)) {
        throw new ApiProblem(
          400,
          'AMOUNT_NOT_ALLOWED',
          'An amount is only accepted for capture or refund.'
        );
      }
      const validation = validateActionAmount(
        suppliedAmount,
        selectedState.maximumAmount,
        context.currency
      );
      if (!validation.valid) {
        throw new ApiProblem(400, validation.code, validation.message, {
          maximumAmount: selectedState.maximumAmount,
          currency: context.currency,
        });
      }
      operationAmount = validation.amount;
    }
    // Always send the currently calculated refundable remainder for a full
    // refund. Omitting an amount after an earlier partial refund can be
    // ambiguous across gateway/API behavior, while the explicit remainder
    // is deterministic and remains bounded by the live refund history.
    if (action === 'refund' && !operationAmount) {
      operationAmount = selectedState.maximumAmount;
    }

    const request = {
      merchantAccountId: context.merchantAccountId,
      transactionId: context.transactionId,
      ...(operationAmount ? { amount: operationAmount } : {}),
    };
    let rawResult;
    operationRequested = true;
    if (action === 'capture') rawResult = await client.captureTransaction(request);
    if (action === 'void') rawResult = await client.voidTransaction(request);
    if (action === 'settle') rawResult = await client.settleTransaction(request);
    if (action === 'refund') rawResult = await client.refundTransaction(request);

    const result = normalizeGatewayResult(rawResult);
    const transaction = result.transaction;
    const verification = actionVerification(transaction, context);
    const outcome = result.success === true && verification.passed
      ? 'succeeded'
      : 'failed';
    let auditEventId = null;
    let audit = { persisted: true };
    try {
      const event = appendActionEvent(
        store,
        context,
        action,
        operationAmount,
        result,
        verification,
        outcome
      );
      auditEventId = event.id;
    } catch (auditError) {
      logger.error('Transaction action audit persistence error:', auditError?.name ?? 'Error');
      audit = {
        persisted: false,
        warning:
          'Braintree returned an action result, but the local audit event could not be saved. Do not retry; inspect the transaction in the Sandbox Control Panel first.',
      };
    }

    const payload = {
      success: result.success === true && verification.passed,
      action,
      relatedEventId: context.root.id,
      braintreeResult: summarizeGatewayResult(result),
      verification,
      controlPanelUrl: buildSandboxTransactionUrl(
        context.gatewayMerchantId || merchantId,
        transaction?.id || context.transactionId
      ),
      auditEventId,
      audit,
      retrySafe: audit.persisted !== false,
    };
    if (transaction && !verification.passed) {
      payload.retrySafe = false;
      throw new ApiProblem(
        502,
        'ROUTE_VERIFICATION_FAILED',
        'Braintree returned the action on a different merchant account or currency. Do not retry; inspect both transactions in the Sandbox Control Panel.',
        payload
      );
    }
    if (result.success !== true) {
      throw new ApiProblem(
        422,
        'BRAINTREE_ACTION_FAILED',
        result.message || 'Braintree did not complete the requested action.',
        payload
      );
    }
    return payload;
  } catch (error) {
    if (!(error instanceof ApiProblem)) {
      logger.error('Transaction action error:', error?.name ?? 'Error');

      // A thrown SDK/network error can be ambiguous: the operation may have
      // reached Braintree. Record that uncertainty when possible.
      if (context && action) {
        try {
          store.append({
            type: 'transaction_action',
            stage: 2,
            action,
            endpoint: `transactions/actions/${action}`,
            scenarioId: context.root.scenarioId,
            intent: context.root.intent,
            resolvedMerchantAccountId: context.merchantAccountId,
            responseMerchantAccountId: null,
            verified: false,
            paymentMethodType: context.root.paymentMethodType,
            amount: operationAmount ?? context.root.amount,
            currency: context.currency,
            outcome: 'gateway_error',
            braintreeId: null,
            relatedEventId: context.root.id,
            originalBraintreeId: context.transactionId,
            request: { action, ...(operationAmount ? { amount: operationAmount } : {}) },
            error: { name: error?.name ?? 'Error', code: error?.code ?? null },
          });
        } catch (auditError) {
          logger.error('Ambiguous transaction action audit error:', auditError?.name ?? 'Error');
        }
      }
    }
    if (!(error instanceof ApiProblem) && operationRequested && context) {
      throw new ApiProblem(
        502,
        'BRAINTREE_ACTION_OUTCOME_UNKNOWN',
        'Braintree did not return a usable action result. Do not retry; inspect the transaction in the Sandbox Control Panel first.',
        {
          retrySafe: false,
          action,
          relatedEventId: context.root.id,
          controlPanelUrl: buildSandboxTransactionUrl(
            context.gatewayMerchantId || merchantId,
            context.transactionId
          ),
        }
      );
    }
    throw error;
  }
}

module.exports = {
  appendActionEvent,
  assertLiveRoute,
  buildActionState,
  findLiveTransaction,
  getTransactionStatus,
  normalizeGatewayResult,
  runTransactionAction,
  transactionFrom,
};
