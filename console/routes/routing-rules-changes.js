'use strict';

/**
 * Routing rules changes: save the presenter's route choices, or restore the starting
 * policy. Both go through the policy writer (lib/catalog/policy-writer) against the
 * server's own catalogue, and answer with a redirect or with the editor and a problem.
 * Used by routing-rules.js.
 */

const { PAYMENT_TYPES } = require('../lib/payments/payment-types');
const { PolicyUpdateError } = require('../lib/catalog/policy-writer');
const { problemView, safeCatalogState } = require('../presentation/route-mapping');

const RESTORE_CONFIRMATION = 'restore-starting-policy';

// Status for each policy-writer failure code. Any other code is a bad request.
const POLICY_ERROR_STATUS = new Map([
  ['CATALOG_REFRESH_FAILED', 503],
  ['POLICY_ROLLBACK_FAILED', 500],
  ['CATALOG_CHANGED_DURING_UPDATE', 409],
  ['POLICY_ACCOUNT_INVALID', 409],
  ['POLICY_BASELINE_NOT_FOUND', 409],
]);

class RouteMappingProblem extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'RouteMappingProblem';
    this.status = status;
    this.code = code;
  }
}

// The currencies that have an active account, in sorted order. Each one gets a row of routes.
function routingCurrencies(state) {
  if (state?.status !== 'ok' || !Array.isArray(state.accounts)) {
    throw new RouteMappingProblem(
      503,
      'CATALOG_UNAVAILABLE',
      'The current Sandbox catalog is unavailable. Refresh discovery before saving.'
    );
  }
  const activeAccounts = state.accounts.filter((account) => account.status === 'active');
  const currencies = [...new Set(activeAccounts.map((account) => account.currency))]
    .filter((currency) => /^[A-Z]{3}$/.test(currency || ''))
    .sort();
  if (currencies.length === 0) {
    throw new RouteMappingProblem(
      503,
      'CATALOG_UNAVAILABLE',
      'No active Sandbox accounts are available for routing rules.'
    );
  }
  return currencies;
}

// A blank or missing route means "not assigned". A repeated field is refused.
function selectedAccountId(body, currency, paymentType) {
  const rawValue = body[`route_${currency}_${paymentType}`];
  if (Array.isArray(rawValue)) {
    throw new RouteMappingProblem(
      400,
      'POLICY_ASSIGNMENT_INVALID',
      'Each route must have one selection.'
    );
  }
  return typeof rawValue === 'string' && rawValue.trim() !== ''
    ? rawValue.trim()
    : null;
}

function assignmentsFromRequest(state, body = {}) {
  const currencies = routingCurrencies(state);
  const assignments = [];
  const selected = new Map();
  for (const currency of currencies) {
    for (const paymentType of PAYMENT_TYPES) {
      const merchantAccountId = selectedAccountId(body, currency, paymentType);
      assignments.push({ currency, paymentType, merchantAccountId });
      selected.set(`${currency}:${paymentType}`, merchantAccountId);
    }
  }
  return { assignments, selected };
}

function requireRestoreConfirmation(body) {
  if (body?.confirmRestore !== RESTORE_CONFIRMATION) {
    throw new RouteMappingProblem(
      400,
      'RESTORE_CONFIRMATION_REQUIRED',
      'Confirm that you want to restore starting routing.'
    );
  }
}

function requireCatalogForRestore(state) {
  if (state?.status !== 'ok' || typeof state.gatewayMerchantId !== 'string') {
    throw new RouteMappingProblem(
      503,
      'CATALOG_UNAVAILABLE',
      'The current Sandbox catalog is unavailable. Refresh discovery before restoring.'
    );
  }
}

// Failures the presenter can act on keep their message. Anything else is hidden
// behind one safe message, so no raw gateway or file text reaches the page.
function publicProblem(error) {
  if (error instanceof RouteMappingProblem) return error;
  if (error instanceof PolicyUpdateError) {
    const status = POLICY_ERROR_STATUS.get(error.code) ?? 400;
    return new RouteMappingProblem(status, error.code, error.message);
  }
  return new RouteMappingProblem(
    500,
    'ROUTE_MAPPING_FAILED',
    'The routing could not be changed safely. The previous routing remains in place.'
  );
}

function createRoutingChanges({ policyWriter, service, pages }) {
  // The editor again, with the problem the presenter needs to see.
  async function answerWithProblem(req, res, next, error, additions) {
    const problem = publicProblem(error);
    try {
      return res.status(problem.status).render(
        'routing-rules',
        await pages.editorModel(req, {
          ...additions,
          problem: problemView(problem.code),
        })
      );
    } catch (renderError) {
      return next(renderError);
    }
  }

  async function save(req, res, next) {
    const currentService = service();
    const state = safeCatalogState(currentService);
    let submittedAssignments = null;
    try {
      const submitted = assignmentsFromRequest(state, req.body);
      submittedAssignments = submitted.selected;
      await policyWriter.save({
        merchantId: state.gatewayMerchantId,
        accounts: state.accounts,
        assignments: submitted.assignments,
        refresh: () => currentService.refresh(),
      });
      return res.redirect(303, '/demo/routes?notice=saved');
    } catch (error) {
      return answerWithProblem(req, res, next, error, { submittedAssignments });
    }
  }

  async function restore(req, res, next) {
    const currentService = service();
    const state = safeCatalogState(currentService);
    try {
      requireRestoreConfirmation(req.body);
      requireCatalogForRestore(state);
      await policyWriter.restore({
        merchantId: state.gatewayMerchantId,
        refresh: () => currentService.refresh(),
      });
      return res.redirect(303, '/demo/routes?notice=restored');
    } catch (error) {
      return answerWithProblem(req, res, next, error, {});
    }
  }

  return { restore, save };
}

module.exports = {
  RESTORE_CONFIRMATION,
  assignmentsFromRequest,
  createRoutingChanges,
  publicProblem,
};
