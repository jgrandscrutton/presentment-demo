'use strict';

// Trusted context for transaction status and actions: the original sale event
// whose route was verified on the current gateway. Every failure is an ApiProblem.

const { ApiProblem } = require('../http');
const { activeAccount } = require('../catalog-access');
const { requireCatalogState, requireRootEvent } = require('../root-events');

function assertTransactionRootShape(event) {
  if (event.type !== 'transaction' || event.relatedEventId) {
    throw new ApiProblem(
      409,
      'ROOT_TRANSACTION_REQUIRED',
      'Actions can only start from an original transaction event, not a route or follow-up event.'
    );
  }
}

// Resolves an original transaction audit event into the trusted context used
// by status and action requests. Each step refuses a different way the event
// cannot be trusted, and the steps run in this order.
function requireRootContext(eventId, service, store) {
  const { event, state } = requireRootEvent(eventId, service, store, {
    noun: 'transaction audit event',
    checkShape: assertTransactionRootShape,
    readCatalog: (catalog) => requireCatalogState(catalog, {
      requireGatewayString: true,
      message: 'Merchant account discovery is unavailable. Refresh the gateway catalog before operating on a transaction.',
    }),
    legacy: { message: 'This legacy event has no gateway identity and is read-only.' },
    historicalMessage: 'This transaction belongs to a different gateway configuration and is read-only.',
  });

  const transactionId = transactionIdFrom(event);
  const merchantAccountId = verifiedMerchantAccountIdFrom(event);
  const account = activeAccountFrom(service, merchantAccountId);
  const currency = currencyFrom(event);
  assertCurrencyMatchesAccount(currency, account);

  return {
    root: event,
    account,
    currency,
    merchantAccountId,
    transactionId,
    gatewayMerchantId: state.gatewayMerchantId,
  };
}

function transactionIdFrom(event) {
  if (typeof event.braintreeId !== 'string' || event.braintreeId.trim() === '') {
    throw new ApiProblem(
      409,
      'TRANSACTION_ID_UNAVAILABLE',
      'This event does not contain a Braintree transaction ID.'
    );
  }
  return event.braintreeId.trim();
}

// The merchant account that actually processed the sale. A response account
// that disagrees with the resolved account, or an unverified route, is read-only.
function verifiedMerchantAccountIdFrom(event) {
  const resolvedMerchantAccountId = event.resolvedMerchantAccountId;
  const responseMerchantAccountId = event.responseMerchantAccountId;
  const merchantAccountId = responseMerchantAccountId || resolvedMerchantAccountId;
  if (
    typeof merchantAccountId !== 'string' ||
    merchantAccountId.trim() === '' ||
    (resolvedMerchantAccountId && responseMerchantAccountId &&
      resolvedMerchantAccountId !== responseMerchantAccountId) ||
    event.verified !== true
  ) {
    throw new ApiProblem(
      409,
      'UNVERIFIED_ROUTE_READ_ONLY',
      'The original route was not verified, so this transaction is read-only.'
    );
  }
  return merchantAccountId;
}

function activeAccountFrom(service, merchantAccountId) {
  const account = activeAccount(service, merchantAccountId);
  if (!account) {
    throw new ApiProblem(
      409,
      'MERCHANT_ACCOUNT_INACTIVE',
      'The original merchant account is no longer active in the discovered catalog. Refresh and review before continuing.'
    );
  }
  return account;
}

function currencyFrom(event) {
  if (typeof event.currency === 'string') return event.currency.trim().toUpperCase();
  if (typeof event.intent?.currency === 'string') return event.intent.currency.trim().toUpperCase();
  return '';
}

function assertCurrencyMatchesAccount(currency, account) {
  if (!/^[A-Z]{3}$/.test(currency) || account.currency !== currency) {
    throw new ApiProblem(
      409,
      'PERSISTED_ROUTE_INVALID',
      'The persisted currency does not match the original merchant account. This transaction is read-only.'
    );
  }
}

module.exports = {
  requireRootContext,
};
