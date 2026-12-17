'use strict';

// Checks that what Braintree returned (a vaulted payment method, a card
// verification, a subscription) belongs to the merchant account and currency the
// routing engine chose. Each check returns a plain report the console shows as
// evidence. Used through ./result.js.

const { PAYMENT_METHOD_CARD, PAYMENT_METHOD_PAYPAL } = require('../payment-methods');
const {
  getCardVerification,
  getSubscription,
  getVaultPaymentMethodInfo,
  optionalCurrencyText,
  normalizeIdentifier,
} = require('./response-shapes');

// The route the routing engine selected, normalized for comparison.
function readExpectedRoute(expectedAccount) {
  return {
    expectedMerchantAccountId: normalizeIdentifier(expectedAccount?.merchantAccountId),
    expectedCurrency: optionalCurrencyText(
      expectedAccount?.currency ?? expectedAccount?.currencyIsoCode
    ),
  };
}

// A vaulted PayPal account proves the vault step only. Merchant-account and
// currency proof is deferred to the first billing result.
function verifyPayPalVault(result, expectedAccount) {
  const methodInfo = getVaultPaymentMethodInfo(result);
  const operationSucceeded = result?.success === true;
  const methodMatched = methodInfo.type === PAYMENT_METHOD_PAYPAL;
  const tokenPresent = Boolean(normalizeIdentifier(methodInfo.paymentMethod?.token));
  const { expectedMerchantAccountId, expectedCurrency } = readExpectedRoute(expectedAccount);
  const passed = operationSucceeded && methodMatched && tokenPresent;

  return {
    passed,
    paymentMethod: PAYMENT_METHOD_PAYPAL,
    methodVerified: passed,
    routeVerified: false,
    operationSucceeded,
    methodMatched,
    tokenPresent,
    merchantAccountMatched: null,
    currencyMatched: null,
    expectedMerchantAccountId,
    actualMerchantAccountId: null,
    expectedCurrency,
    actualCurrency: null,
    routeEvidence: 'deferred_to_billing',
    explanation: passed
      ? 'Braintree vaulted the PayPal account; merchant-account and currency proof is deferred to the first billing result.'
      : 'Braintree did not return proof of a successfully vaulted PayPal payment method.',
  };
}

// A vaulted card must be verified on the selected merchant account and currency.
function verifyCardVault(result, expectedAccount) {
  const verification = getCardVerification(result);
  const actualStatus = normalizeIdentifier(verification?.status)?.toLowerCase() || null;
  const actualMerchantAccountId = normalizeIdentifier(verification?.merchantAccountId);
  const actualCurrency = optionalCurrencyText(verification?.currencyIsoCode);
  const { expectedMerchantAccountId, expectedCurrency } = readExpectedRoute(expectedAccount);
  const operationSucceeded = result?.success === true;
  const statusVerified = actualStatus === 'verified';
  const merchantAccountMatched = Boolean(
    expectedMerchantAccountId && actualMerchantAccountId === expectedMerchantAccountId
  );
  const currencyMatched = Boolean(
    expectedCurrency && actualCurrency === expectedCurrency
  );
  const passed = operationSucceeded &&
    statusVerified &&
    merchantAccountMatched &&
    currencyMatched;

  return {
    passed,
    operationSucceeded,
    statusVerified,
    merchantAccountMatched,
    currencyMatched,
    actualStatus,
    expectedMerchantAccountId,
    actualMerchantAccountId,
    expectedCurrency,
    actualCurrency,
    explanation: passed
      ? 'Braintree vaulted and verified the card on the selected merchant account and currency.'
      : 'The vault operation, card verification status, merchant account, or currency did not match the selected route.',
  };
}

function verifyVaultResult(result, expectedAccount, paymentMethod = PAYMENT_METHOD_CARD) {
  if (paymentMethod === PAYMENT_METHOD_PAYPAL) {
    return verifyPayPalVault(result, expectedAccount);
  }
  return verifyCardVault(result, expectedAccount);
}

// Every returned subscription transaction must sit on the selected account and
// currency. Transaction currencies are only proven when a transaction exists.
function verifySubscriptionRoute(subscriptionOrResult, expectedAccount) {
  const subscription = getSubscription(subscriptionOrResult);
  const { expectedMerchantAccountId, expectedCurrency } = readExpectedRoute(expectedAccount);
  const actualMerchantAccountId = normalizeIdentifier(subscription?.merchantAccountId);
  const transactions = Array.isArray(subscription?.transactions)
    ? subscription.transactions
    : [];
  const transactionMerchantAccountIds = transactions.map(
    (transaction) => normalizeIdentifier(transaction?.merchantAccountId)
  );
  const transactionCurrencies = transactions.map(
    (transaction) => optionalCurrencyText(transaction?.currencyIsoCode)
  );
  const merchantAccountMatched = Boolean(
    subscription &&
    expectedMerchantAccountId &&
    actualMerchantAccountId === expectedMerchantAccountId
  );
  const transactionMerchantAccountsMatched = transactions.every(
    (_transaction, index) =>
      Boolean(expectedMerchantAccountId) &&
      transactionMerchantAccountIds[index] === expectedMerchantAccountId
  );
  const transactionCurrenciesMatched = Boolean(expectedCurrency) && transactions.every(
    (_transaction, index) => transactionCurrencies[index] === expectedCurrency
  );
  const passed = merchantAccountMatched &&
    transactionMerchantAccountsMatched &&
    transactionCurrenciesMatched;

  return {
    passed,
    merchantAccountMatched,
    transactionMerchantAccountsMatched,
    transactionCurrenciesMatched,
    currencyEvidenceAvailable: transactions.length > 0,
    expectedMerchantAccountId,
    actualMerchantAccountId,
    expectedCurrency,
    transactionMerchantAccountIds,
    transactionCurrencies,
    explanation: passed
      ? transactions.length > 0
        ? 'Braintree returned the selected merchant account and matching transaction currencies.'
        : 'Braintree returned the selected merchant account; no subscription transaction exists yet.'
      : 'The subscription merchant account or a returned transaction did not match the selected route.',
  };
}

function verifyMerchantAccount(result, expectedMerchantAccountId) {
  const actualMerchantAccountId = result?.transaction?.merchantAccountId ?? null;

  return {
    passed:
      typeof expectedMerchantAccountId === 'string' &&
      actualMerchantAccountId === expectedMerchantAccountId,
    expectedMerchantAccountId,
    actualMerchantAccountId,
    explanation:
      actualMerchantAccountId === expectedMerchantAccountId
        ? 'Braintree returned the merchant account selected by the routing engine.'
        : 'The merchant account returned by Braintree did not match the selected route.',
  };
}

module.exports = {
  verifyMerchantAccount,
  verifySubscriptionRoute,
  verifyVaultResult,
};
