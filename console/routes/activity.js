'use strict';

/**
 * Activity page (/demo/log): the event log as the presenter reads it, the view
 * model that builds its rows and filters, and the router that serves it and the
 * reset action. Row wording lives in presentation/activity-rows.js.
 */

const express = require('express');

const {
  buildSandboxSubscriptionUrl,
  buildSandboxTransactionUrl,
} = require('../lib/braintree/result');
const { getRuntimeCatalogService } = require('../lib/catalog/runtime');
const eventStore = require('../lib/events/store');
const { redact } = require('../lib/inspector/redact');
const { ApiProblem, sendProblem } = require('../lib/http');
const { explainWebhookKind } = require('../lib/webhooks/events');
const { displayTimestamp } = require('../presentation/format');
const {
  ACTION_ROW_TITLES,
  CATEGORY_BY_TYPE,
  SAVED_CARD_CHARGE_REASON,
  TONE_ICONS,
  accountCheckLabel,
  accountCheckTone,
  accountIdFrom,
  currentAccounts,
  currentStateByPayment,
  displayAmount,
  eventStatus,
  isSampleRecord,
  labelForAccount,
  paymentMethodLabel,
  presetTitlesFor,
  readableThreeDSecureStatus,
  safeCatalogState,
  scenarioLabelFor,
  selectedValue,
  statusLabelForRow,
  statusTone,
  threeDSecureShortLabel,
  threeDSecureSummary,
  threeDSecureTone,
  uniqueStrings,
} = require('../presentation/activity-rows');

const ALL_FILTER = '__all__';
const LEGACY_FILTER = '__legacy__';
const VIEW_PAYMENTS = 'payments';
const VIEW_ALL = 'all';
const ROUTE_DECISION_TYPE = 'route_resolution';
const RESET_CONFIRMATION_HEADER = 'X-Demo-Reset-Confirmation';
const RESET_CONFIRMATION_VALUE = 'clear-local-demo-events';
const RESET_SCOPE = 'local_event_store';

function option(value, label, selected) {
  return { value, label, selected: value === selected };
}

function viewIncludes(view, event) {
  return view === VIEW_ALL || event.type !== ROUTE_DECISION_TYPE;
}

function buildActivityViewModel({
  service,
  store = eventStore,
  query = {},
} = {}) {
  if (!service || typeof service.getState !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  if (!store || typeof store.list !== 'function') {
    throw new TypeError('A readable event store is required');
  }

  const state = safeCatalogState(service);
  const accounts = currentAccounts(service, state);
  const accountMap = new Map(accounts.map((account) => [account.merchantAccountId, account]));
  const presetTitles = presetTitlesFor(service, state);
  const allEvents = store.list().map((event) => redact(event));
  const currentGateway = state.gatewayMerchantId || null;
  const historicalGateways = uniqueStrings(
    allEvents.map((event) => event.gatewayMerchantId)
  ).filter((gateway) => gateway !== currentGateway);
  const hasLegacy = allEvents.some((event) => !event.gatewayMerchantId);
  const gatewayValues = new Set([
    ALL_FILTER,
    ...(currentGateway ? [currentGateway] : []),
    ...historicalGateways,
    ...(hasLegacy ? [LEGACY_FILTER] : []),
  ]);
  const defaultGateway = currentGateway || ALL_FILTER;
  const gatewayFilter = selectedValue(query.gateway, gatewayValues, defaultGateway);
  const viewFilter = selectedValue(
    query.view,
    new Set([VIEW_PAYMENTS, VIEW_ALL]),
    VIEW_PAYMENTS
  );

  const currencies = uniqueStrings(allEvents.map((event) => event.currency));
  const accountIds = uniqueStrings(allEvents.map(accountIdFrom));
  const currencyFilter = selectedValue(
    query.currency,
    new Set([ALL_FILTER, ...currencies]),
    ALL_FILTER
  );
  const accountFilter = selectedValue(
    query.account,
    new Set([ALL_FILTER, ...accountIds]),
    ALL_FILTER
  );

  const inView = allEvents.filter((event) => viewIncludes(viewFilter, event));
  const hiddenCount = allEvents.length - inView.length;

  const filtered = inView.filter((event) => {
    const gatewayMatches = gatewayFilter === ALL_FILTER ||
      (gatewayFilter === LEGACY_FILTER
        ? !event.gatewayMerchantId
        : event.gatewayMerchantId === gatewayFilter);
    const currencyMatches = currencyFilter === ALL_FILTER ||
      event.currency === currencyFilter;
    const accountMatches = accountFilter === ALL_FILTER ||
      accountIdFrom(event) === accountFilter;
    return gatewayMatches && currencyMatches && accountMatches;
  });

  const activeAccountIds = new Set(
    accounts
      .filter((account) => account.status === 'active')
      .map((account) => account.merchantAccountId)
  );
  const currentStates = currentStateByPayment(allEvents);
  const rows = filtered.reverse().map((event) => {
    const accountId = accountIdFrom(event);
    const account = labelForAccount(accountId, accountMap);
    const sample = isSampleRecord(event);
    const isWebhook = event.type === 'webhook';
    const isDisputeRecord = ['dispute_action', 'dispute_search'].includes(event.type);
    const isTransactionRecord = ['transaction', 'transaction_action'].includes(event.type);
    const isRootTransaction = event.type === 'transaction' && !event.relatedEventId;
    const isCurrentGateway = Boolean(
      currentGateway && event.gatewayMerchantId === currentGateway
    );
    const canOperate = Boolean(
      !sample &&
      isRootTransaction &&
      isCurrentGateway &&
      event.verified === true &&
      event.braintreeId &&
      activeAccountIds.has(accountId)
    );
    // A charge taken from a saved card (one-off or a later cycle) is linked to
    // its recurring payment. Activity cannot act on it, so it names the Control
    // Panel as the place to refund or void it.
    const savedCardCharge = event.type === 'transaction' && Boolean(event.relatedEventId);
    const controlPanelUrl = sample
      ? null
      : event.type === 'subscription' || event.type === 'subscription_action'
        ? buildSandboxSubscriptionUrl(event.gatewayMerchantId, event.subscriptionId)
        : buildSandboxTransactionUrl(event.gatewayMerchantId, event.braintreeId);
    const threeDSecure = threeDSecureSummary(event);
    const currentRaw = event.type === 'transaction' ? currentStates.get(event.id) : null;
    const statusRaw = currentRaw || eventStatus(event) || event.outcome || null;
    const scenarioLabel = scenarioLabelFor(event, presetTitles);
    const actionTitle = event.type === 'transaction_action'
      ? ACTION_ROW_TITLES[event.action]
      : undefined;
    const paymentMethod = paymentMethodLabel(event.paymentMethodType);

    return {
      ...event,
      timestampLabel: displayTimestamp(event.timestamp, event.timestamp || 'Unknown time'),
      amountLabel: displayAmount(event),
      scenarioLabel,
      // An action row is named for what it did; its context is the payment.
      rowTitle: actionTitle || scenarioLabel,
      rowContext: actionTitle ? scenarioLabel : paymentMethod,
      scenarioId: event.scenarioId || null,
      webhookExplanation: explainWebhookKind(event.webhookKind),
      categoryLabel: CATEGORY_BY_TYPE.get(event.type) || 'Activity',
      accountLabel: account.label,
      statusLabel: statusLabelForRow(event, statusRaw),
      paymentMethodLabel: paymentMethod,
      threeDSecureLabel: threeDSecure.label,
      threeDSecureRecorded: threeDSecure.label !== 'Not recorded',
      threeDSecureClass: threeDSecure.className,
      threeDSecureToneClass: `is-${threeDSecureTone(event, threeDSecure)}`,
      verificationLabel: accountCheckLabel(event.verified),
      verificationTone: accountCheckTone(event.verified, statusTone(statusRaw)),
      verificationIcon: TONE_ICONS[accountCheckTone(event.verified, statusTone(statusRaw))],
      statusTone: statusTone(statusRaw),
      statusIcon: TONE_ICONS[statusTone(statusRaw)],
      threeDSecureShortLabel: threeDSecureShortLabel(threeDSecure.label, threeDSecure.className),
      canOperate,
      operationHeading: canOperate
        ? 'Live transaction controls'
        : isTransactionRecord && !sample
          ? 'Transaction details'
          : 'Recorded event',
      operationReason: canOperate
        ? 'Checking live Braintree status…'
        : sample
          ? 'Sample records are made for this demo only and do not exist in Braintree, so there are no live controls for them.'
          : isDisputeRecord
            ? 'Dispute records are evidence only here. Respond to disputes from the Disputes page.'
            : isWebhook
              ? 'Signed webhooks are evidence only. There are no live controls for them.'
              : event.type === ROUTE_DECISION_TYPE
                ? 'This route decision is a record only. Use Run a payment for any next step.'
                : !isTransactionRecord
                  ? 'This saved method or subscription record is a record only. Use Run a payment for any next step.'
                  : savedCardCharge
                    ? SAVED_CARD_CHARGE_REASON
                    : !isRootTransaction
                      ? 'Only original transaction rows can be operated on.'
                    : !isCurrentGateway
                      ? 'Historical and legacy gateway events are read-only.'
                      : !activeAccountIds.has(accountId)
                        ? 'This account is no longer in use, so this payment is read-only.'
                        : 'The original route was not verified.',
      isFollowUp: Boolean(event.relatedEventId),
      controlPanelUrl,
      // The one read-only charge whose refund or void happens in the Control
      // Panel. Its link is shown on the page.
      controlPanelOnly: Boolean(savedCardCharge && !sample && controlPanelUrl),
    };
  });

  const currencyOptions = [
    option(ALL_FILTER, 'All currencies', currencyFilter),
    ...currencies.map((currency) => option(currency, currency, currencyFilter)),
  ];
  const accountLabelCounts = new Map();
  for (const accountId of accountIds) {
    const label = labelForAccount(accountId, accountMap).label;
    accountLabelCounts.set(label, (accountLabelCounts.get(label) || 0) + 1);
  }
  const accountOptions = [
    option(ALL_FILTER, 'All merchant accounts', accountFilter),
    ...accountIds.map((accountId) => {
      const account = labelForAccount(accountId, accountMap);
      const duplicated = accountLabelCounts.get(account.label) > 1;
      const currency = accountMap.get(accountId)?.currency;
      return option(
        accountId,
        duplicated && currency ? `${account.label} · ${currency}` : account.label,
        accountFilter
      );
    }),
  ];
  // Only route decisions exist and the presenter chose no filter: nothing was
  // filtered out, so the empty state must not say it was.
  const filtersApplied = currencyFilter !== ALL_FILTER ||
    accountFilter !== ALL_FILTER ||
    gatewayFilter !== defaultGateway;
  const hiddenRoutesOnly = inView.length === 0 && hiddenCount > 0 && !filtersApplied;

  return {
    title: 'Activity',
    catalogAvailable: state.status === 'ok',
    selectedView: viewFilter,
    selectedGateway: gatewayFilter,
    selectedCurrency: currencyFilter,
    selectedAccount: accountFilter,
    currencyOptions,
    accountOptions,
    rows,
    hasRows: rows.length > 0,
    nothingRecorded: allEvents.length === 0,
    visibleCount: rows.length,
    totalCount: inView.length,
    // The count says "of N" only when the filters hide rows from the view.
    filtersHideRows: filtered.length < inView.length,
    entryNoun: inView.length === 1 ? 'entry' : 'entries',
    hiddenCount,
    hiddenRoutesOnly,
  };
}

function createActivityRouter({
  catalogService,
  getCatalogService = getRuntimeCatalogService,
  store = eventStore,
} = {}) {
  if (!catalogService && typeof getCatalogService !== 'function') {
    throw new TypeError('A catalog service is required');
  }
  const router = express.Router();

  router.get('/', (req, res, next) => {
    try {
      return res.render('activity', {
        layout: false,
        ...buildActivityViewModel({
          service: catalogService || getCatalogService(),
          store,
          query: req.query || {},
        }),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/reset', (req, res) => {
    if (!req.is('application/json')) {
      return sendProblem(res, new ApiProblem(
        415,
        'RESET_JSON_REQUIRED',
        'Clearing the activity history accepts only an explicit JSON request.'
      ));
    }
    if (
      req.get(RESET_CONFIRMATION_HEADER) !== RESET_CONFIRMATION_VALUE ||
      req.body?.scope !== RESET_SCOPE
    ) {
      return sendProblem(res, new ApiProblem(
        400,
        'RESET_CONFIRMATION_REQUIRED',
        'Confirm the local-only clear from the Activity page before continuing.'
      ));
    }
    if (typeof store?.clear !== 'function') {
      return sendProblem(res, new ApiProblem(
        503,
        'RESET_UNAVAILABLE',
        'The activity history cannot be cleared right now. Nothing in Braintree was changed.'
      ));
    }

    try {
      const removed = store.clear();
      return res.status(200).json({
        success: true,
        clearedLocalEvents: Number.isInteger(removed) && removed >= 0 ? removed : 0,
        braintreeObjectsChanged: false,
      });
    } catch {
      return sendProblem(res, new ApiProblem(
        500,
        'RESET_FAILED',
        'Local demo history could not be cleared. Nothing in Braintree was changed.'
      ));
    }
  });

  return router;
}

module.exports = {
  ALL_FILTER,
  LEGACY_FILTER,
  VIEW_PAYMENTS,
  VIEW_ALL,
  RESET_CONFIRMATION_HEADER,
  RESET_CONFIRMATION_VALUE,
  RESET_SCOPE,
  buildActivityViewModel,
  readableThreeDSecureStatus,
  createActivityRouter,
};
