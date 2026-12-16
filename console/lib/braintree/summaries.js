'use strict';

// Turns Braintree SDK objects (transactions, subscriptions, vault results, gateway
// results) into the plain, redacted summaries the console stores and renders.
// Only whitelisted fields are copied. Used through ./result.js.

const { REDACTED, redact } = require('../inspector/redact');
const { PAYMENT_METHOD_PAYPAL } = require('../payment-methods');
const { extractThreeDSecureInfo } = require('../three-d-secure');
const {
  getCardVerification,
  getCustomer,
  getSubscription,
  getVaultPaymentMethodInfo,
  pickSafeFields,
  serializeValue,
} = require('./response-shapes');

const SAFE_TRANSACTION_FIELDS = [
  'id',
  'status',
  'type',
  'amount',
  'currencyIsoCode',
  'merchantAccountId',
  'orderId',
  'paymentInstrumentType',
  'processorAuthorizationCode',
  'processorResponseCode',
  'processorResponseText',
  'processorSettlementResponseCode',
  'processorSettlementResponseText',
  'networkResponseCode',
  'networkResponseText',
  'gatewayRejectionReason',
  'avsErrorResponseCode',
  'avsPostalCodeResponseCode',
  'avsStreetAddressResponseCode',
  'cvvResponseCode',
  'processedWithNetworkToken',
  'networkTransactionId',
  'createdAt',
  'updatedAt',
  'refundIds',
  'refundedTransactionId',
];

// Fraud-screening fields from the transaction's riskData. No device data or
// other request values are copied here.
const SAFE_RISK_DATA_FIELDS = [
  'decision',
  'decisionReasons',
  'deviceDataCaptured',
  'fraudServiceProvider',
  'transactionRiskScore',
];

const SAFE_CARD_FIELDS = [
  'cardType',
  'last4',
  'maskedNumber',
  'default',
  'createdAt',
  'updatedAt',
];

const SAFE_CARD_VERIFICATION_FIELDS = [
  'id',
  'status',
  'amount',
  'currencyIsoCode',
  'merchantAccountId',
  'processorResponseCode',
  'processorResponseText',
  'processorResponseType',
  'networkResponseCode',
  'networkResponseText',
  'gatewayRejectionReason',
  'avsErrorResponseCode',
  'avsPostalCodeResponseCode',
  'avsStreetAddressResponseCode',
  'cvvResponseCode',
  'createdAt',
];

const SAFE_SUBSCRIPTION_FIELDS = [
  'id',
  'merchantAccountId',
  'status',
  'planId',
  'price',
  'balance',
  'billingDayOfMonth',
  'billingPeriodStartDate',
  'billingPeriodEndDate',
  'currentBillingCycle',
  'numberOfBillingCycles',
  'daysPastDue',
  'failureCount',
  'firstBillingDate',
  'nextBillingDate',
  'nextBillingPeriodAmount',
  'neverExpires',
  'paidThroughDate',
  'trialDuration',
  'trialDurationUnit',
  'trialPeriod',
  'createdAt',
  'updatedAt',
];

function summarizeDiagnosticText(value) {
  if (typeof value !== 'string') return null;

  return redact(value).replace(
    /((?:(?:payment[ _-]?method|vault)[ _-]?token|token)\s*(?::|=|\bis\b)\s*)[^\s,;}]+/gi,
    REDACTED
  );
}

function summarizeTransaction(transaction) {
  if (!transaction || typeof transaction !== 'object') {
    return null;
  }

  const summary = Object.fromEntries(
    SAFE_TRANSACTION_FIELDS
      .filter((field) => transaction[field] !== undefined && transaction[field] !== null)
      .map((field) => [field, serializeValue(transaction[field])])
  );
  const threeDSecureInfo = extractThreeDSecureInfo(transaction.threeDSecureInfo);
  if (threeDSecureInfo) summary.threeDSecureInfo = { ...threeDSecureInfo };
  const riskData = summarizeRiskData(transaction.riskData);
  if (riskData) summary.riskData = riskData;

  return redact(summary);
}

function summarizeRiskData(riskData) {
  if (!riskData || typeof riskData !== 'object') return null;

  const summary = Object.fromEntries(
    SAFE_RISK_DATA_FIELDS
      .filter((field) => riskData[field] !== undefined && riskData[field] !== null)
      .map((field) => [
        field,
        Array.isArray(riskData[field])
          ? riskData[field].map((item) => serializeValue(item))
          : serializeValue(riskData[field]),
      ])
  );

  return Object.keys(summary).length > 0 ? redact(summary) : null;
}

function summarizeCardVerification(verification) {
  return pickSafeFields(verification, SAFE_CARD_VERIFICATION_FIELDS);
}

function summarizeVaultResult(result) {
  const customer = getCustomer(result);
  const { paymentMethod, type } = getVaultPaymentMethodInfo(result);
  const directResult = result && typeof result === 'object';
  const inferredSuccess = Boolean(customer || paymentMethod);

  return {
    success: typeof result?.success === 'boolean' ? result.success : inferredSuccess,
    message: summarizeDiagnosticText(result?.message),
    customer: customer
      ? pickSafeFields(customer, ['id', 'createdAt', 'updatedAt'])
      : null,
    paymentMethod: type === PAYMENT_METHOD_PAYPAL
      ? {
          type: PAYMENT_METHOD_PAYPAL,
          ...(pickSafeFields(paymentMethod, ['default', 'createdAt', 'updatedAt']) || {}),
        }
      : summarizeCardPaymentMethod(paymentMethod),
    verification: type === PAYMENT_METHOD_PAYPAL
      ? null
      : summarizeCardVerification(getCardVerification(result)),
    validationErrors: summarizeValidationErrors(directResult ? result.errors : null),
  };
}

function summarizeCardPaymentMethod(paymentMethod) {
  return pickSafeFields(paymentMethod, SAFE_CARD_FIELDS);
}

function summarizeSubscription(subscriptionOrResult) {
  const subscription = getSubscription(subscriptionOrResult);
  if (!subscription) return null;

  const summary = Object.fromEntries(
    SAFE_SUBSCRIPTION_FIELDS
      .filter((field) => subscription[field] !== undefined && subscription[field] !== null)
      .map((field) => [field, serializeValue(subscription[field])])
  );

  if (Array.isArray(subscription.transactions)) {
    summary.transactions = subscription.transactions
      .map(summarizeTransaction)
      .filter(Boolean);
  }

  return redact(summary);
}

function summarizeValidationErrors(errors) {
  if (!errors) {
    return [];
  }

  let entries = [];

  if (typeof errors.deepErrors === 'function') {
    try {
      entries = errors.deepErrors();
    } catch {
      entries = [];
    }
  } else if (Array.isArray(errors)) {
    entries = errors;
  }

  return entries.map((error) => redact({
    attribute: error?.attribute ?? null,
    code: error?.code == null ? null : String(error.code),
    message: summarizeDiagnosticText(error?.message) ?? 'Braintree validation failed',
  }));
}

function summarizeGatewayResult(result) {
  return {
    success: result?.success === true,
    message: summarizeDiagnosticText(result?.message),
    transaction: summarizeTransaction(result?.transaction),
    validationErrors: summarizeValidationErrors(result?.errors),
  };
}

module.exports = {
  summarizeCardVerification,
  summarizeGatewayResult,
  summarizeSubscription,
  summarizeTransaction,
  summarizeVaultResult,
};
