'use strict';

// Shared authority checks for the operations that start from a stored audit
// event (disputes, transactions and recurring). Each *authority.js module
// supplies its own shape rules and messages; this file owns the common order:
// well-formed ID, stored event, catalog, then gateway identity.

const { ApiProblem } = require('./http');

const EVENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

function retryDetails(retrySafe) {
  return retrySafe === undefined ? {} : { retrySafe };
}

// Shared prefix of the three root-authority checks: a well-formed event ID
// that exists in the local store. `noun` only changes the message text.
function loadEvent(eventId, store, { noun, retrySafe } = {}) {
  if (typeof eventId !== 'string' || !EVENT_ID_PATTERN.test(eventId)) {
    throw new ApiProblem(400, 'INVALID_EVENT_ID', `Choose a valid ${noun}.`, retryDetails(retrySafe));
  }

  const event = store.get(eventId);
  if (!event) {
    throw new ApiProblem(404, 'EVENT_NOT_FOUND', `That ${noun} was not found.`, retryDetails(retrySafe));
  }
  return event;
}

// Reads the catalog and fails with CATALOG_UNAVAILABLE unless it is usable.
// Each consumer chooses which fields must be present and whether it also
// needs the discovered account list.
function requireCatalogState(service, {
  message,
  retrySafe,
  requireGatewayString = false,
  requireAccountsArray = false,
  preferStateErrorMessage = false,
  loadAccounts = false,
}) {
  let state;
  try {
    state = service.getState();
  } catch {
    state = null;
  }
  const usable = state?.status === 'ok' &&
    (!requireGatewayString || typeof state.gatewayMerchantId === 'string') &&
    (!requireAccountsArray || Array.isArray(state.accounts));
  if (!usable) {
    throw new ApiProblem(
      503,
      'CATALOG_UNAVAILABLE',
      (preferStateErrorMessage && state?.error?.message) || message,
      retryDetails(retrySafe)
    );
  }
  if (!loadAccounts) return { state };

  let accounts;
  try {
    accounts = service.getMerchantAccounts();
  } catch {
    throw new ApiProblem(503, 'CATALOG_UNAVAILABLE', message, retryDetails(retrySafe));
  }
  return { state, accounts };
}

// Gateway identity check. A legacy event (no gatewayMerchantId) gets its own
// code when `legacy` is supplied; otherwise it is reported as historical.
function assertCurrentGateway(event, state, { legacy = null, historicalMessage, retrySafe } = {}) {
  if (legacy && !event.gatewayMerchantId) {
    throw new ApiProblem(409, 'LEGACY_EVENT_READ_ONLY', legacy.message, retryDetails(retrySafe));
  }
  if (!event.gatewayMerchantId || event.gatewayMerchantId !== state.gatewayMerchantId) {
    throw new ApiProblem(409, 'HISTORICAL_GATEWAY_READ_ONLY', historicalMessage, retryDetails(retrySafe));
  }
}

// Resolves a stored audit event into the trusted root of an action. `checkShape`
// runs right after the event loads and before any catalog read, so each module's
// type and stage refusals keep their place in the order. `readCatalog` maps the
// service to `{ state, ... }`. Every failure is an ApiProblem.
function requireRootEvent(eventId, service, store, {
  noun,
  retrySafe,
  checkShape,
  readCatalog,
  legacy,
  historicalMessage,
}) {
  const event = loadEvent(eventId, store, { noun, retrySafe });
  if (checkShape) checkShape(event);
  const catalog = readCatalog(service);
  assertCurrentGateway(event, catalog.state, { legacy, historicalMessage, retrySafe });
  return { event, ...catalog };
}

module.exports = {
  EVENT_ID_PATTERN,
  requireCatalogState,
  requireRootEvent,
};
