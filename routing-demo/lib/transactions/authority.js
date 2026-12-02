'use strict';

const { ApiProblem } = require('../http');
const { activeAccount } = require('../catalog-access');
const { assertCurrentGateway, loadEvent, requireCatalogState } = require('../root-events');

// Resolves an original transaction audit event into the trusted context used
// by status and action requests. Every failure is an ApiProblem.
function requireRootContext(eventId, service, store) {
  const event = loadEvent(eventId, store, { noun: 'transaction audit event' });
  if (event.type !== 'transaction' || event.relatedEventId) {
    throw new ApiProblem(
      409,
      'ROOT_TRANSACTION_REQUIRED',
      'Actions can only start from an original transaction event, not a route or follow-up event.'
    );
  }

  const { state } = requireCatalogState(service, {
    requireGatewayString: true,
    message: 'Merchant account discovery is unavailable. Refresh the gateway catalog before operating on a transaction.',
  });
  assertCurrentGateway(event, state, {
    legacy: { message: 'This legacy event has no gateway identity and is read-only.' },
    historicalMessage: 'This transaction belongs to a different gateway configuration and is read-only.',
  });

  if (typeof event.braintreeId !== 'string' || event.braintreeId.trim() === '') {
    throw new ApiProblem(
      409,
      'TRANSACTION_ID_UNAVAILABLE',
      'This event does not contain a Braintree transaction ID.'
    );
  }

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

  const account = activeAccount(service, merchantAccountId);
  if (!account) {
    throw new ApiProblem(
      409,
      'MERCHANT_ACCOUNT_INACTIVE',
      'The original merchant account is no longer active in the discovered catalog. Refresh and review before continuing.'
    );
  }

  const currency = typeof event.currency === 'string'
    ? event.currency.trim().toUpperCase()
    : typeof event.intent?.currency === 'string'
      ? event.intent.currency.trim().toUpperCase()
      : '';
  if (!/^[A-Z]{3}$/.test(currency) || account.currency !== currency) {
    throw new ApiProblem(
      409,
      'PERSISTED_ROUTE_INVALID',
      'The persisted currency does not match the original merchant account. This transaction is read-only.'
    );
  }

  return {
    root: event,
    account,
    currency,
    merchantAccountId,
    transactionId: event.braintreeId.trim(),
    gatewayMerchantId: state.gatewayMerchantId,
  };
}

module.exports = {
  requireRootContext,
};
