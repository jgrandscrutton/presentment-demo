'use strict';

// Read-only accessors over the validated catalog state: merchant account lookups,
// plan lookups and the route checks that a payment or subscription must pass. Each
// accessor reads the current state through readState and throws when discovery has
// not succeeded. Used by ./service.js, which owns the state and the refresh.

const { frozenCopy } = require('./copies');
const { CatalogUnavailableError, MerchantAccountNotFoundError } = require('./errors');
const { SAFE_IDENTIFIER_PATTERN } = require('../values');

class PlanCatalogUnavailableError extends CatalogUnavailableError {
  constructor(message = 'The subscription plan catalog is unavailable.') {
    super(message);
    this.name = 'PlanCatalogUnavailableError';
    this.code = 'PLAN_CATALOG_UNAVAILABLE';
  }
}

// The message is plain English for the room; the raw plan ID travels as
// technicalDetail in the API response only.
class PlanNotFoundError extends Error {
  constructor(planId) {
    super('That subscription plan is not available any more. Refresh the page and choose a plan again.');
    this.name = 'PlanNotFoundError';
    this.code = 'PLAN_NOT_FOUND';
    this.planId = planId;
    this.technicalDetail = `Subscription plan ${planId} is not in the current catalog.`;
  }
}

class PlanRouteMismatchError extends Error {
  constructor(planId, currency) {
    super('That subscription plan is not available for this route.');
    this.name = 'PlanRouteMismatchError';
    this.code = 'PLAN_ROUTE_MISMATCH';
    this.planId = planId;
    this.currency = currency;
    this.technicalDetail = `Subscription plan ${planId} is not available for the ${currency} recurring route.`;
  }
}

function requirePlanCurrency(currency) {
  if (typeof currency !== 'string' || !/^[A-Za-z]{3}$/.test(currency.trim())) {
    throw new TypeError('A valid three-letter plan currency is required.');
  }
  return currency.trim().toUpperCase();
}

function normalizePlanId(planId) {
  if (
    typeof planId !== 'string' ||
    !SAFE_IDENTIFIER_PATTERN.test(planId.trim())
  ) {
    throw new TypeError('A valid subscription plan ID is required.');
  }
  return planId.trim();
}

function createCatalogQueries(readState) {
  function getState() {
    return frozenCopy(readState());
  }

  function requireAvailableState() {
    const state = readState();
    if (state.status !== 'ok') {
      throw new CatalogUnavailableError(
        state.error?.message || 'Merchant account discovery has not completed.'
      );
    }
    return state;
  }

  function getMerchantAccounts() {
    return frozenCopy(requireAvailableState().accounts);
  }

  function getPublicMerchantAccounts() {
    return getMerchantAccounts();
  }

  function getMerchantAccountByKey(key) {
    const account = requireAvailableState().accounts.find(
      (candidate) => candidate.key === key
    );
    return account ? frozenCopy(account) : undefined;
  }

  function getMerchantAccountById(merchantAccountId) {
    const account = requireAvailableState().accounts.find(
      (candidate) => candidate.merchantAccountId === merchantAccountId
    );
    return account ? frozenCopy(account) : undefined;
  }

  function getDefaultMerchantAccount() {
    const account = requireAvailableState().accounts.find(
      (candidate) => candidate.isDefault
    );
    return account ? frozenCopy(account) : undefined;
  }

  function hasMerchantAccountId(merchantAccountId) {
    return requireAvailableState().accounts.some(
      (account) =>
        account.merchantAccountId === merchantAccountId &&
        account.status === 'active'
    );
  }

  function assertMerchantAccountId(merchantAccountId) {
    if (!hasMerchantAccountId(merchantAccountId)) {
      throw new MerchantAccountNotFoundError(merchantAccountId);
    }
    return merchantAccountId;
  }

  function getPlans() {
    return frozenCopy(requireAvailableState().plans);
  }

  function getPlansForCurrency(currency) {
    const normalizedCurrency = requirePlanCurrency(currency);
    return frozenCopy(
      requireAvailableState().plans.filter(
        (plan) => plan.currency === normalizedCurrency
      )
    );
  }

  function getPlanById(planId) {
    const normalizedPlanId = normalizePlanId(planId);
    const plan = requireAvailableState().plans.find(
      (candidate) => candidate.id === normalizedPlanId
    );
    return plan ? frozenCopy(plan) : undefined;
  }

  // A plan may only be used on a route whose currency matches the plan and that
  // has an active account for recurring payments in that currency.
  function assertPlanForRoute(planId, currency) {
    const availableState = requireAvailableState();
    if (availableState.planDiscovery.status !== 'ok') {
      throw new PlanCatalogUnavailableError(
        availableState.planDiscovery.error?.message ||
          'Subscription plan discovery has not completed.'
      );
    }

    const normalizedPlanId = normalizePlanId(planId);
    const normalizedCurrency = requirePlanCurrency(currency);
    const plan = availableState.plans.find(
      (candidate) => candidate.id === normalizedPlanId
    );
    if (!plan) throw new PlanNotFoundError(normalizedPlanId);
    if (plan.currency !== normalizedCurrency) {
      throw new PlanRouteMismatchError(normalizedPlanId, normalizedCurrency);
    }

    const hasRecurringRoute = availableState.accounts.some(
      (account) =>
        account.status === 'active' &&
        account.currency === normalizedCurrency &&
        account.paymentTypes.includes('recurring')
    );
    if (!hasRecurringRoute) {
      throw new PlanRouteMismatchError(normalizedPlanId, normalizedCurrency);
    }

    return frozenCopy(plan);
  }

  return {
    getState,
    getMerchantAccounts,
    getPublicMerchantAccounts,
    getMerchantAccountByKey,
    getMerchantAccountById,
    getDefaultMerchantAccount,
    hasMerchantAccountId,
    assertMerchantAccountId,
    getPlans,
    getPlansForCurrency,
    getPlanById,
    assertPlanForRoute,
  };
}

module.exports = {
  PlanCatalogUnavailableError,
  PlanNotFoundError,
  PlanRouteMismatchError,
  createCatalogQueries,
};
