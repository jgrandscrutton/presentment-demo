'use strict';

// The merchant account and plan catalog for the connected gateway: discovery,
// routing-policy overlay, the validated state the console reads, and refresh.
// Created by console/startup.js and the verify scripts, then installed with
// lib/catalog/runtime.js. The read-only accessors live in ./catalog-queries.js.

const {
  discoverMerchantAccounts,
  MerchantAccountDiscoveryError,
} = require('../braintree/discover-merchant-accounts');
const {
  discoverPlans: discoverBraintreePlans,
  normalizePlanDiscovery,
  PlanDiscoveryError,
  planWarning,
} = require('../braintree/discover-plans');
const { buildMerchantAccountCatalog } = require('./build-catalog');
const { deepFreeze } = require('./copies');
const { emptyCatalogState } = require('./runtime');
const { loadRoutingPolicy, warning } = require('./policy');
const { validateDemoRatesForCurrencies } = require('../money/demo-fx');
const {
  PlanCatalogUnavailableError,
  PlanNotFoundError,
  PlanRouteMismatchError,
  createCatalogQueries,
} = require('./catalog-queries');

function assertSandboxEnvironment(environment) {
  const normalized = typeof environment === 'string'
    ? environment.trim().toLowerCase()
    : '';
  if (normalized !== 'sandbox') {
    throw new TypeError('Dynamic merchant account discovery is restricted to Sandbox');
  }
  return 'sandbox';
}

function safeFailure(error) {
  if (error instanceof MerchantAccountDiscoveryError) {
    return {
      code: error.code,
      message: error.message,
    };
  }

  if (
    error instanceof TypeError &&
    /default account|merchant account catalog|discovered merchant account/i.test(error.message)
  ) {
    return {
      code: 'INVALID_DISCOVERY_RESULT',
      message: 'Braintree Sandbox returned an invalid merchant account catalog.',
    };
  }

  if (
    error instanceof TypeError &&
    /demo (?:GBP )?rate|conversion rate/i.test(error.message)
  ) {
    return {
      code: 'DEMO_RATE_CONFIGURATION_INVALID',
      message:
        'The fixed demo-rate configuration does not cover every discovered account currency.',
    };
  }

  return {
    code: 'MERCHANT_ACCOUNT_DISCOVERY_FAILED',
    message: 'Unable to load merchant accounts from Braintree Sandbox.',
  };
}

function safePlanFailure(error) {
  if (error instanceof PlanDiscoveryError) {
    return {
      code: error.code,
      message: error.message,
    };
  }

  return {
    code: 'PLAN_DISCOVERY_FAILED',
    message: 'Unable to load subscription plans from Braintree Sandbox.',
  };
}

function eligiblePlansForCatalog(plans, accounts, warnings) {
  const recurringCurrencies = new Set(
    accounts
      .filter(
        (account) =>
          account.status === 'active' &&
          account.paymentTypes.includes('recurring')
      )
      .map((account) => account.currency)
  );

  return plans.filter((plan) => {
    if (recurringCurrencies.has(plan.currency)) return true;

    warnings.push(planWarning(
      'PLAN_CURRENCY_UNROUTABLE',
      'A subscription plan uses a currency with no active recurring route, so it was left out.',
      `Subscription plan ${plan.id} uses ${plan.currency}, which has no active recurring route, and was excluded.`
    ));
    return false;
  });
}

function isoTimestamp(now) {
  const value = now();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError('Catalog clock returned an invalid date');
  }
  return date.toISOString();
}

// A policy the loader could not produce is treated as no policy, with a warning.
async function loadPolicyForRefresh(policyLoader, gatewayMerchantId, policiesDirectory) {
  try {
    return await policyLoader({
      merchantId: gatewayMerchantId,
      ...(policiesDirectory ? { policiesDirectory } : {}),
    });
  } catch {
    return {
      policy: null,
      warnings: [
        warning(
          'POLICY_LOAD_FAILED',
          `The routing policy for gateway ${gatewayMerchantId} could not be loaded; automatic assignment is active.`
        ),
      ],
    };
  }
}

// The status the console shows for the routing policy file. A file that was
// read but rejected by the catalog build keeps its reason; otherwise the
// catalog's own status is used.
function policyStatusFor(catalog, policyResult) {
  if (catalog.policyStatus !== 'none') return catalog.policyStatus;
  if (policyResult?.source === 'mismatch') return 'ignored';
  if (['invalid', 'unreadable'].includes(policyResult?.source)) return 'rejected';
  return 'none';
}

// Adds the plan warnings to `warnings` (in place) and returns the plan status.
// A plan failure does not fail the refresh: one-time and merchant-managed
// recurring demos still work without plans.
async function discoverPlansFor(planDiscoverer, gateway, catalog, warnings) {
  try {
    const discoveryResult = normalizePlanDiscovery(await planDiscoverer(gateway));
    warnings.push(...discoveryResult.warnings);
    return {
      status: 'ok',
      error: null,
      plans: eligiblePlansForCatalog(discoveryResult.plans, catalog.accounts, warnings),
    };
  } catch (error) {
    const failure = safePlanFailure(error);
    warnings.push(warning(
      'PLAN_DISCOVERY_FAILED',
      'Subscription plans could not be loaded; one-time and merchant-managed recurring demos remain available.'
    ));
    return { status: 'failed', error: failure, plans: [] };
  }
}

function assertCatalogOptions({
  environment,
  merchantId,
  discover,
  planDiscoverer,
  policyLoader,
}) {
  assertSandboxEnvironment(environment);
  if (typeof merchantId !== 'string' || merchantId.trim() === '') {
    throw new TypeError('A configured Braintree merchant ID is required');
  }
  if (
    typeof discover !== 'function' ||
    typeof planDiscoverer !== 'function' ||
    typeof policyLoader !== 'function'
  ) {
    throw new TypeError('Catalog discovery and policy loader functions are required');
  }
}

// Returns a function that starts run() only when no run is in flight. Every caller
// that arrives during a run gets that same promise, so refreshes never overlap.
function singleFlight(run) {
  let inFlight = null;

  return function runOrJoin() {
    if (inFlight) return inFlight;

    const current = run();
    inFlight = current;
    current.finally(() => {
      if (inFlight === current) inFlight = null;
    });
    return current;
  };
}

function createCatalogService({
  gateway,
  merchantId,
  environment = 'sandbox',
  policiesDirectory,
  discover = discoverMerchantAccounts,
  discoverPlans: planDiscoverer = discoverBraintreePlans,
  policyLoader = loadRoutingPolicy,
  now = () => new Date(),
} = {}) {
  assertCatalogOptions({ environment, merchantId, discover, planDiscoverer, policyLoader });

  const gatewayMerchantId = merchantId.trim();
  let state = emptyCatalogState({ gatewayMerchantId });
  const queries = createCatalogQueries(() => state);

  // Clearing accounts before I/O makes refresh fail closed: callers can never
  // route against a stale snapshot while new discovery is in flight.
  function markRefreshInProgress() {
    state = emptyCatalogState({
      gatewayMerchantId,
      error: {
        code: 'DISCOVERY_IN_PROGRESS',
        message: 'Merchant account discovery is in progress.',
      },
    });
  }

  async function discoverCatalog() {
    const discoveredAccounts = await discover(gateway);
    validateDemoRatesForCurrencies(
      discoveredAccounts.map((account) => account.currency)
    );
    const policyResult = await loadPolicyForRefresh(
      policyLoader,
      gatewayMerchantId,
      policiesDirectory
    );
    const catalog = buildMerchantAccountCatalog({
      merchantId: gatewayMerchantId,
      discoveredAccounts,
      policy: policyResult?.policy || null,
      warnings: Array.isArray(policyResult?.warnings)
        ? policyResult.warnings
        : [],
    });
    return { catalog, policyStatus: policyStatusFor(catalog, policyResult) };
  }

  async function runRefresh() {
    markRefreshInProgress();

    try {
      const { catalog, policyStatus } = await discoverCatalog();
      const combinedWarnings = [...catalog.warnings];
      const planDiscovery = await discoverPlansFor(
        planDiscoverer,
        gateway,
        catalog,
        combinedWarnings
      );
      const discoveredAt = isoTimestamp(now);

      state = deepFreeze({
        status: 'ok',
        gatewayMerchantId,
        discoveredAt,
        error: null,
        warnings: combinedWarnings,
        policyStatus,
        accounts: catalog.accounts,
        planDiscovery: {
          status: planDiscovery.status,
          discoveredAt: planDiscovery.status === 'ok' ? discoveredAt : null,
          error: planDiscovery.error,
        },
        plans: planDiscovery.plans,
      });
    } catch (error) {
      state = emptyCatalogState({
        status: 'failed',
        gatewayMerchantId,
        error: safeFailure(error),
      });
    }

    return queries.getState();
  }

  return Object.freeze({
    refresh: singleFlight(runRefresh),
    ...queries,
  });
}

module.exports = {
  createCatalogService,
  PlanCatalogUnavailableError,
  PlanNotFoundError,
  PlanRouteMismatchError,
};
