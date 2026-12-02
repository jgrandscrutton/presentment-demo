'use strict';

const express = require('express');

const {
  emptyCatalogState,
  getRuntimeCatalogService,
} = require('../lib/catalog/runtime');
const eventStore = require('../lib/events/store');
const { PAYMENT_METHOD_LABELS } = require('../lib/payment-methods');

const PAYMENT_TYPE_LABELS = Object.freeze({
  one_time: 'One-time',
  recurring: 'Recurring',
});

const THREE_D_SECURE_LABELS = Object.freeze({
  required: 'Required',
  optional: 'Optional',
});

function safeText(value, fallback = 'Unavailable') {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : fallback;
}

function displayTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/London',
  }).format(date);
}

function readableWebhookKind(value) {
  const normalized = safeText(value, 'Webhook notification');
  return normalized
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function routingSetUpLabel(policyStatus) {
  if (policyStatus === 'applied') return 'Your routing rules are in use';
  if (typeof policyStatus !== 'string' || ['not_loaded', 'none'].includes(policyStatus)) {
    return 'Automatic routing only';
  }
  return 'Routing rules need review';
}

function safeCatalogState(service, stateOverride) {
  const fallback = emptyCatalogState({
    status: 'failed',
    error: { message: 'Merchant account details are unavailable.' },
  });

  try {
    const candidate = stateOverride || service.getState();
    return candidate && typeof candidate === 'object' && !Array.isArray(candidate)
      ? candidate
      : fallback;
  } catch {
    return fallback;
  }
}

function accountView(account) {
  const paymentTypes = Array.isArray(account?.paymentTypes)
    ? account.paymentTypes.filter((value) => PAYMENT_TYPE_LABELS[value])
    : [];
  const paymentMethods = Array.isArray(account?.paymentMethods)
    ? account.paymentMethods.filter((value) => PAYMENT_METHOD_LABELS[value])
    : [];
  const threeDSecurePolicy = THREE_D_SECURE_LABELS[account?.threeDSecurePolicy]
    ? account.threeDSecurePolicy
    : null;
  const status = safeText(account?.status, 'unknown').toLowerCase();

  return {
    merchantAccountId: safeText(account?.merchantAccountId),
    label: safeText(account?.label, 'Unlabelled account'),
    currency: /^[A-Z]{3}$/.test(account?.currency || '')
      ? account.currency
      : '—',
    status,
    statusLabel: status === 'active' ? 'Active' : 'Not active',
    isDefault: account?.isDefault === true,
    routeLabel: paymentTypes.length > 0
      ? paymentTypes.map((value) => PAYMENT_TYPE_LABELS[value]).join(' · ')
      : 'Not used for payments yet',
    methodLabel: paymentMethods.length > 0
      ? paymentMethods.map((value) => PAYMENT_METHOD_LABELS[value]).join(' · ')
      : 'None switched on',
    threeDSecureLabel: threeDSecurePolicy
      ? THREE_D_SECURE_LABELS[threeDSecurePolicy]
      : 'Not configured',
    statusTone: status === 'active' ? 'passed' : 'failed',
  };
}

// Presentation only: each readiness check reads as a glyph plus a label. A
// verdict line counts the checks that need attention.
const TONE_ICONS = Object.freeze({ passed: '✓', warning: '!', failed: '✕' });
const STATE_TONES = Object.freeze({ 'is-passed': 'passed', 'is-warning': 'warning' });

function toneFor(stateClass) {
  return STATE_TONES[stateClass] || 'failed';
}

function readinessSummary(checks) {
  const readyCount = checks.filter((check) => check.tone === 'passed').length;
  const attention = checks.length - readyCount;
  const anyFailed = checks.some((check) => check.tone === 'failed');
  const verdictTone = attention === 0 ? 'passed' : anyFailed ? 'failed' : 'warning';
  return {
    checks: checks.map((check) => ({ ...check, icon: TONE_ICONS[check.tone] })),
    readyCount,
    checkCount: checks.length,
    verdictTone,
    verdictIcon: TONE_ICONS[verdictTone],
    verdictLabel: attention === 0
      ? 'Ready to present'
      : `${attention} of ${checks.length} checks need attention`,
  };
}

function planCoverage(state, accounts) {
  const recurringCurrencies = [...new Set(
    accounts
      .filter(
        (account) =>
          account.status === 'active' &&
          Array.isArray(account.paymentTypes) &&
          account.paymentTypes.includes('recurring') &&
          /^[A-Z]{3}$/.test(account.currency || '')
      )
      .map((account) => account.currency)
  )].sort();
  const plans = Array.isArray(state.plans) ? state.plans : [];

  return recurringCurrencies.map((currency) => {
    const matching = plans.filter((plan) => plan?.currency === currency);
    return {
      currency,
      planCount: matching.length,
      planCountLabel: `${matching.length} ${matching.length === 1 ? 'plan' : 'plans'}`,
      available: matching.length > 0,
      stateClass: matching.length > 0 ? 'is-passed' : 'is-failed',
      planLabels: matching.map((plan) =>
        safeText(plan?.name, safeText(plan?.id, 'Unnamed plan'))
      ),
    };
  });
}

function latestWebhookEvidence(store) {
  let events;
  try {
    events = store.list();
  } catch {
    return {
      eventStoreAvailable: false,
      latestWebhook: null,
    };
  }

  // Sample notifications (sent from the disputes page) are signed locally by the
  // SDK. They prove nothing about the receiver or Braintree, so they are never
  // evidence here, even when they are the newest webhook event.
  const latest = Array.isArray(events)
    ? events.filter((event) => event?.type === 'webhook' && event.sample !== true).at(-1)
    : null;
  if (!latest) {
    return {
      eventStoreAvailable: true,
      latestWebhook: null,
    };
  }

  return {
    eventStoreAvailable: true,
    latestWebhook: {
      kindLabel: readableWebhookKind(latest.webhookKind),
      timestampLabel: displayTimestamp(
        latest.webhookTimestamp || latest.timestamp
      ),
      receiverLabel: 'Recorded in this demo\'s history',
      receiverClass: 'is-passed',
      linked:
        latest.verified === true &&
        typeof latest.relatedEventId === 'string' &&
        latest.relatedEventId !== '',
      linkedLabel:
        latest.verified === true &&
        typeof latest.relatedEventId === 'string' &&
        latest.relatedEventId !== ''
          ? 'Linked to a verified payment'
          : 'Not linked to a verified payment',
      linkedClass:
        latest.verified === true &&
        typeof latest.relatedEventId === 'string' &&
        latest.relatedEventId !== ''
          ? 'is-passed'
          : 'is-warning',
    },
  };
}

function webhookConfiguration(environment = process.env) {
  const configured = typeof environment.WEBHOOK_PUBLIC_URL === 'string'
    ? environment.WEBHOOK_PUBLIC_URL.trim()
    : '';
  if (configured === '') {
    return {
      state: 'unconfigured',
      stateClass: 'is-warning',
      label: 'Notification address not set up',
      shortLabel: 'Not set up',
      technicalDetail:
        'WEBHOOK_PUBLIC_URL is not set. Start the dedicated receiver and approved HTTPS tunnel before a live webhook demo.',
    };
  }

  try {
    const url = new URL(configured);
    const valid =
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      url.pathname === '/api/webhooks/braintree' &&
      url.search === '' &&
      url.hash === '' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
    if (!valid) throw new TypeError('Invalid webhook URL');
  } catch {
    return {
      state: 'misconfigured',
      stateClass: 'is-failed',
      label: 'Notification address needs attention',
      shortLabel: 'Needs attention',
      technicalDetail:
        'WEBHOOK_PUBLIC_URL must be an HTTPS URL ending at /api/webhooks/braintree.',
    };
  }

  return {
    state: 'unconfirmed',
    stateClass: 'is-warning',
    label: 'Address set up · not yet confirmed',
    shortLabel: 'Not confirmed',
    technicalDetail:
      'WEBHOOK_PUBLIC_URL is configured. This page does not call it.',
  };
}

const REFRESH_OUTCOME = Object.freeze({
  succeeded: 'ok',
  failed: 'failed',
  error: 'error',
});

const REFRESH_RESULTS = Object.freeze({
  [REFRESH_OUTCOME.succeeded]: Object.freeze({
    succeeded: true,
    stateClass: 'is-passed',
    title: 'Details refreshed',
    message:
      'Merchant accounts and plans were reloaded. Nothing in Braintree was created or changed.',
  }),
  [REFRESH_OUTCOME.failed]: Object.freeze({
    succeeded: false,
    stateClass: 'is-failed',
    title: 'Refresh did not complete',
    message:
      'Merchant account details are still unavailable. No payment, customer, saved payment method, subscription, dispute or transaction change was requested.',
  }),
  [REFRESH_OUTCOME.error]: Object.freeze({
    succeeded: false,
    stateClass: 'is-failed',
    title: 'Refresh could not run',
    message:
      'The check failed safely. Nothing in Braintree was created or changed.',
  }),
});

function refreshResultFor(outcome) {
  if (typeof outcome !== 'string' || !Object.hasOwn(REFRESH_RESULTS, outcome)) return null;
  return { ...REFRESH_RESULTS[outcome] };
}

function buildPreflightViewModel({
  service,
  store = eventStore,
  environment = process.env,
  stateOverride,
  refreshResult = null,
} = {}) {
  if (!service || typeof service.getState !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  if (!store || typeof store.list !== 'function') {
    throw new TypeError('A readable event store is required');
  }

  const state = safeCatalogState(service, stateOverride);
  const catalogAvailable = state.status === 'ok';
  const rawAccounts = catalogAvailable && Array.isArray(state.accounts)
    ? state.accounts
    : [];
  const accounts = rawAccounts.map(accountView);
  const activeAccounts = rawAccounts.filter((account) => account?.status === 'active');
  const warnings = Array.isArray(state.warnings)
    ? state.warnings.map((item) => ({
        code: safeText(item?.code, 'CATALOG_WARNING'),
        message: safeText(item?.message, 'Braintree reported a warning for this account.'),
        technicalDetail: typeof item?.technicalDetail === 'string' ? item.technicalDetail : '',
      }))
    : [];
  const coverage = planCoverage(state, rawAccounts);
  const missingPlanCurrencies = coverage.filter((item) => !item.available).length;
  const methods = [...new Set(
    activeAccounts.flatMap((account) =>
      Array.isArray(account.paymentMethods) ? account.paymentMethods : []
    )
  )].filter((method) => PAYMENT_METHOD_LABELS[method]);
  const webhookEvidence = latestWebhookEvidence(store);
  const webhook = webhookConfiguration(environment);
  const planDiscoveryStatus = safeText(state.planDiscovery?.status, 'not_run');
  const activeCount = accounts.filter((account) => account.status === 'active').length;
  const routingClass = state.policyStatus === 'applied' ? 'is-passed' : 'is-warning';
  const planClass = planDiscoveryStatus === 'ok' && missingPlanCurrencies === 0
    ? 'is-passed'
    : planDiscoveryStatus === 'failed'
      ? 'is-failed'
      : 'is-warning';
  const readiness = readinessSummary([
    {
      label: 'Merchant accounts',
      tone: toneFor(catalogAvailable ? 'is-passed' : 'is-failed'),
      stateLabel: catalogAvailable ? 'Ready' : 'Unavailable',
      detail: `${activeCount} of ${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'} active`,
      anchor: '#discovery',
    },
    {
      label: 'Routing set-up',
      tone: toneFor(routingClass),
      stateLabel: routingSetUpLabel(state.policyStatus),
      detail: warnings.length > 0
        ? `${warnings.length} account ${warnings.length === 1 ? 'warning' : 'warnings'} to review`
        : 'No account warnings',
      anchor: '#discovery',
    },
    {
      label: 'Payment methods',
      tone: toneFor(methods.length > 0 ? 'is-passed' : 'is-failed'),
      stateLabel: methods.length > 0 ? 'Ready' : 'None found',
      detail: methods.length > 0
        ? methods.map((method) => PAYMENT_METHOD_LABELS[method]).join(', ')
        : 'No active account accepts a payment method yet',
      anchor: '#accounts',
    },
    {
      label: 'Subscription plans',
      tone: toneFor(planClass),
      stateLabel: planDiscoveryStatus === 'ok'
        ? missingPlanCurrencies === 0 ? 'Ready' : 'Gaps found'
        : planDiscoveryStatus === 'failed' ? 'Could not load' : 'Not checked',
      detail: coverage.length === 0
        ? 'No recurring route needs a plan right now'
        : `${coverage.length - missingPlanCurrencies} of ${coverage.length} recurring ${coverage.length === 1 ? 'currency has' : 'currencies have'} a plan`,
      anchor: '#plans',
    },
    {
      label: 'Notifications',
      tone: toneFor(webhook.stateClass),
      stateLabel: webhook.shortLabel,
      detail: 'Live notifications are not confirmed yet',
      anchor: '#webhook',
    },
  ]);

  return {
    title: 'Readiness check',
    readiness,
    refreshResult,
    catalogAvailable,
    catalogStatus: safeText(state.status, 'not_run'),
    gatewayMerchantId: safeText(state.gatewayMerchantId, 'Not configured'),
    discoveredAtLabel: state.discoveredAt
      ? displayTimestamp(state.discoveredAt)
      : 'Not yet checked',
    // Empty when the snapshot is current: the page says nothing it does not need to.
    discoveryMessage: catalogAvailable
      ? ''
      : safeText(
          state.error?.message,
          'Merchant account details have not been loaded yet.'
        ),
    policyStatusRaw: safeText(state.policyStatus, 'not_loaded'),
    warnings,
    hasWarnings: warnings.length > 0,
    accountCount: accounts.length,
    activeAccountCount: accounts.filter((account) => account.status === 'active').length,
    accounts,
    hasAccounts: accounts.length > 0,
    methodLabel: methods.length > 0
      ? methods.map((method) => PAYMENT_METHOD_LABELS[method]).join(' · ')
      : 'None found yet',
    planDiscoveryStatus,
    planDiscoveryLabel: planDiscoveryStatus === 'ok'
      ? missingPlanCurrencies === 0
        ? 'Plans ready'
        : 'Plan gaps found'
      : planDiscoveryStatus === 'failed'
        ? 'Plans could not be loaded'
        : 'Plans not checked',
    planDiscoveryMessage: planDiscoveryStatus === 'failed'
      ? 'Braintree subscription plans could not be loaded. Refresh the details to try again.'
      : coverage.length === 0
        ? 'No active recurring route needs a subscription plan right now.'
        : `${coverage.length - missingPlanCurrencies} of ${coverage.length} recurring currencies have at least one subscription plan.`,
    planCoverage: coverage,
    hasPlanCoverage: coverage.length > 0,
    webhook,
    ...webhookEvidence,
  };
}

function createDemoPreflightRouter({
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  store = eventStore,
  environment = process.env,
} = {}) {
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  const router = express.Router();

  function currentService() {
    return catalogService || getCatalogService();
  }

  router.get('/', (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      return res.render('demo-preflight', {
        layout: false,
        ...buildPreflightViewModel({
          service: currentService(),
          store,
          environment,
          refreshResult: refreshResultFor(req.query?.refresh),
        }),
      });
    } catch (error) {
      return next(error);
    }
  });

  // The refresh is a POST so a reload never repeats it. It redirects (303) to
  // GET, which renders the outcome named in the query string. The outcome is a
  // fixed code, so the URL never carries merchant data or error details.
  router.post('/refresh', async (req, res) => {
    const service = currentService();
    let outcome = REFRESH_OUTCOME.error;
    try {
      const state = await service.refresh();
      outcome = state?.status === 'ok' ? REFRESH_OUTCOME.succeeded : REFRESH_OUTCOME.failed;
    } catch {
      outcome = REFRESH_OUTCOME.error;
    }
    res.set('Cache-Control', 'no-store');
    return res.redirect(303, `/demo/preflight?refresh=${outcome}`);
  });

  return router;
}

const router = createDemoPreflightRouter();
router.buildPreflightViewModel = buildPreflightViewModel;
router.createDemoPreflightRouter = createDemoPreflightRouter;
router.webhookConfiguration = webhookConfiguration;

module.exports = router;
module.exports.buildPreflightViewModel = buildPreflightViewModel;
module.exports.createDemoPreflightRouter = createDemoPreflightRouter;
module.exports.webhookConfiguration = webhookConfiguration;
