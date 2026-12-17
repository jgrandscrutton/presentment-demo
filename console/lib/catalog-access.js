'use strict';

// Reads the catalog service defensively for the routes and the disputes service:
// a throwing service becomes "no catalog" or a failed state, never an uncaught
// error. Used by routes/api.js, presentation/activity.js, presentation/readiness.js,
// routes/routing-rules.js and lib/disputes/service.js.

const { ApiProblem } = require('./http');

// Catalog state for callers that only need "ok or not" and treat a throwing
// service as no state at all.
function readCatalogState(service) {
  try {
    return service.getState();
  } catch {
    return null;
  }
}

// Catalog state for the demo API, which reports a throwing service as a
// failed state so the response can carry `catalog.status`.
function safeCatalogState(service) {
  try {
    return service.getState();
  } catch {
    return {
      status: 'failed',
      gatewayMerchantId: null,
      discoveredAt: null,
      error: null,
      warnings: [],
      accounts: [],
    };
  }
}

// Accounts only when the catalog is usable, otherwise null.
function availableCatalog(service) {
  const state = safeCatalogState(service);
  if (state.status !== 'ok') return null;
  try {
    return service.getMerchantAccounts();
  } catch {
    return null;
  }
}

function availableAccount(service, merchantAccountId) {
  let account;
  if (typeof service.getMerchantAccountById === 'function') {
    account = service.getMerchantAccountById(merchantAccountId);
  } else if (typeof service.getMerchantAccounts === 'function') {
    account = service.getMerchantAccounts().find(
      (candidate) => candidate.merchantAccountId === merchantAccountId
    );
  }
  return account?.status === 'active' ? account : null;
}

// Active account with the given ID, or null. Lookup failures are treated as
// "not active" so the caller reports its own problem.
function activeAccount(service, merchantAccountId) {
  try {
    return availableAccount(service, merchantAccountId);
  } catch {
    return null;
  }
}

// Problem answer for a payment-facing request when no usable catalog is available.
function catalogUnavailableProblem(service) {
  const state = safeCatalogState(service);
  return new ApiProblem(
    503,
    'CATALOG_UNAVAILABLE',
    state.error?.message ||
      'Merchant account discovery is unavailable. Refresh the connected Sandbox accounts before routing a payment.',
    { catalog: { status: state.status, discoveredAt: state.discoveredAt || null } }
  );
}

// Gateway errors that mean the selected account is no longer locally active.
// These are answered without a Braintree request having been made.
function isLocallyBlockedGatewayError(error) {
  return ['CATALOG_UNAVAILABLE', 'UNKNOWN_MERCHANT_ACCOUNT'].includes(error?.code);
}

module.exports = {
  activeAccount,
  availableCatalog,
  catalogUnavailableProblem,
  isLocallyBlockedGatewayError,
  readCatalogState,
  safeCatalogState,
};
