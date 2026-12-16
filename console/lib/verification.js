'use strict';

// Checks that a Braintree result matches the server-owned route: merchant
// account, currency and payment method. Each check reports the expected and the
// actual value, so the audit event and the refusal can show what differed.

const {
  summarizeGatewayResult,
  verifySubscriptionRoute,
} = require('./braintree/result');
const { paymentMethodFromInstrumentType } = require('./payment-methods');

function verifyTransactionCurrency(result, expectedCurrency) {
  const actualCurrency = typeof result?.transaction?.currencyIsoCode === 'string'
    ? result.transaction.currencyIsoCode.trim().toUpperCase()
    : null;
  const normalizedExpectedCurrency = typeof expectedCurrency === 'string'
    ? expectedCurrency.trim().toUpperCase()
    : null;
  const passed = Boolean(
    normalizedExpectedCurrency && actualCurrency === normalizedExpectedCurrency
  );

  return {
    passed,
    expectedCurrency: normalizedExpectedCurrency,
    actualCurrency,
    explanation: passed
      ? 'Braintree returned the currency selected by the routing engine.'
      : 'The currency returned by Braintree did not match the selected route.',
  };
}

function verifyTransactionPaymentMethod(result, expectedPaymentMethod) {
  const actualInstrumentType = typeof result?.transaction?.paymentInstrumentType === 'string'
    ? result.transaction.paymentInstrumentType.trim().toLowerCase()
    : null;
  const actualPaymentMethod = paymentMethodFromInstrumentType(actualInstrumentType);
  const passed = Boolean(
    expectedPaymentMethod && actualPaymentMethod === expectedPaymentMethod
  );

  return {
    passed,
    expectedPaymentMethod,
    actualPaymentMethod,
    actualInstrumentType,
    explanation: passed
      ? 'Braintree returned the selected payment method.'
      : 'The payment method returned by Braintree did not match the selected method.',
  };
}

function transactionRouteVerification(result, account, paymentMethod = 'card') {
  const transaction = result?.transaction;
  const expectedMerchantAccountId = account?.merchantAccountId ?? null;
  const expectedCurrency = account?.currency ?? null;
  const actualMerchantAccountId = transaction?.merchantAccountId ?? null;
  const actualCurrency = transaction?.currencyIsoCode ?? null;
  const actualPaymentMethod = paymentMethodFromInstrumentType(
    transaction?.paymentInstrumentType
  );
  const instrumentMatched = actualPaymentMethod === paymentMethod;
  const passed = Boolean(
    transaction &&
    actualMerchantAccountId === expectedMerchantAccountId &&
    actualCurrency === expectedCurrency &&
    instrumentMatched
  );
  return {
    passed,
    expectedMerchantAccountId,
    actualMerchantAccountId,
    expectedCurrency,
    actualCurrency,
    expectedPaymentMethod: paymentMethod,
    actualPaymentMethod,
    instrumentMatched,
    explanation: passed
      ? 'Braintree returned the payment method, merchant account, and currency selected by the server.'
      : 'The payment method, merchant account, or currency returned by Braintree did not match the selected route.',
  };
}

function combinedVerification(vaultVerification, routeVerification, subject) {
  const passed = vaultVerification?.passed === true && routeVerification?.passed === true;
  return {
    passed,
    vaultVerified: vaultVerification?.passed === true,
    routeVerified: routeVerification?.passed === true,
    expectedMerchantAccountId: routeVerification?.expectedMerchantAccountId ??
      vaultVerification?.expectedMerchantAccountId ?? null,
    actualMerchantAccountId: routeVerification?.actualMerchantAccountId ??
      vaultVerification?.actualMerchantAccountId ?? null,
    expectedCurrency: routeVerification?.expectedCurrency ??
      vaultVerification?.expectedCurrency ?? null,
    actualCurrency: routeVerification?.actualCurrency ??
      vaultVerification?.actualCurrency ?? null,
    expectedPaymentMethod: routeVerification?.expectedPaymentMethod ??
      vaultVerification?.paymentMethod ?? null,
    actualPaymentMethod: routeVerification?.actualPaymentMethod ?? null,
    actualPaymentMethods: routeVerification?.actualPaymentMethods ?? null,
    instrumentEvidenceAvailable:
      routeVerification?.instrumentEvidenceAvailable ?? null,
    instrumentMatched: routeVerification?.instrumentMatched ??
      vaultVerification?.methodMatched ?? false,
    explanation: passed
      ? `The vaulted payment method and ${subject} match the server-owned route.`
      : `The vaulted payment method or ${subject} did not match the server-owned route.`,
  };
}

function subscriptionVerification(result, account, planId, paymentMethod = 'card') {
  const routeVerification = verifySubscriptionRoute(result, account);
  const subscription = result?.subscription || result;
  const actualPlanId = typeof subscription?.planId === 'string'
    ? subscription.planId
    : null;
  const planMatched = actualPlanId === planId;
  const transactions = Array.isArray(subscription?.transactions)
    ? subscription.transactions
    : [];
  const returnedMethods = transactions.map((transaction) =>
    paymentMethodFromInstrumentType(transaction?.paymentInstrumentType)
  );
  const instrumentMatched = transactions.length === 0 ||
    returnedMethods.every((method) => method === paymentMethod);
  return {
    ...routeVerification,
    passed: routeVerification.passed && planMatched && instrumentMatched,
    planMatched,
    expectedPaymentMethod: paymentMethod,
    actualPaymentMethods: returnedMethods,
    instrumentEvidenceAvailable: transactions.length > 0,
    instrumentMatched,
    expectedPlanId: planId,
    actualPlanId,
    explanation: routeVerification.passed && planMatched && instrumentMatched
      ? routeVerification.explanation
      : 'The subscription payment method, merchant account, currency evidence, or plan did not match the selected route.',
  };
}

// Message from a gateway result, or the caller's fallback.
function safeResultMessage(result, fallback) {
  return summarizeGatewayResult(result).message || fallback;
}

module.exports = {
  combinedVerification,
  safeResultMessage,
  subscriptionVerification,
  transactionRouteVerification,
  verifyTransactionCurrency,
  verifyTransactionPaymentMethod,
};
