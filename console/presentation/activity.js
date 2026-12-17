'use strict';

/**
 * Activity page (/demo/log) view model: the filters the presenter can pick, the
 * event rows they narrow to, and what each row may do. Row wording lives in
 * presentation/activity-rows.js. Read by routes/activity.js and the activity tests.
 */

const {
  buildSandboxSubscriptionUrl,
  buildSandboxTransactionUrl,
} = require('../lib/braintree/result');
const eventStore = require('../lib/events/store');
const { redact } = require('../lib/inspector/redact');
const { explainWebhookKind } = require('../lib/webhooks/events');
const { displayTimestamp } = require('./format');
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
  safeCatalogState,
  scenarioLabelFor,
  selectedValue,
  statusLabelForRow,
  statusTone,
  threeDSecureShortLabel,
  threeDSecureSummary,
  threeDSecureTone,
  uniqueStrings,
} = require('./activity-rows');

const ALL_FILTER = '__all__';
const LEGACY_FILTER = '__legacy__';
const VIEW_PAYMENTS = 'payments';
const VIEW_ALL = 'all';
const ROUTE_DECISION_TYPE = 'route_resolution';

function option(value, label, selected) {
  return { value, label, selected: value === selected };
}

// The default view hides route decisions; "all" shows them too.
function viewIncludes(view, event) {
  return view === VIEW_ALL || event.type !== ROUTE_DECISION_TYPE;
}

function gatewayValuesFor(allEvents, currentGateway) {
  const historicalGateways = uniqueStrings(
    allEvents.map((event) => event.gatewayMerchantId)
  ).filter((gateway) => gateway !== currentGateway);
  const hasLegacy = allEvents.some((event) => !event.gatewayMerchantId);
  return new Set([
    ALL_FILTER,
    ...(currentGateway ? [currentGateway] : []),
    ...historicalGateways,
    ...(hasLegacy ? [LEGACY_FILTER] : []),
  ]);
}

// Each filter takes the query value only when it is one the page offers.
function selectedFilters(query, allEvents, currentGateway) {
  const currencies = uniqueStrings(allEvents.map((event) => event.currency));
  const accountIds = uniqueStrings(allEvents.map(accountIdFrom));
  const defaultGateway = currentGateway || ALL_FILTER;
  return {
    currencies,
    accountIds,
    defaultGateway,
    gateway: selectedValue(
      query.gateway,
      gatewayValuesFor(allEvents, currentGateway),
      defaultGateway
    ),
    view: selectedValue(
      query.view,
      new Set([VIEW_PAYMENTS, VIEW_ALL]),
      VIEW_PAYMENTS
    ),
    currency: selectedValue(
      query.currency,
      new Set([ALL_FILTER, ...currencies]),
      ALL_FILTER
    ),
    account: selectedValue(
      query.account,
      new Set([ALL_FILTER, ...accountIds]),
      ALL_FILTER
    ),
  };
}

function eventMatchesFilters(event, filters) {
  const gatewayMatches = filters.gateway === ALL_FILTER ||
    (filters.gateway === LEGACY_FILTER
      ? !event.gatewayMerchantId
      : event.gatewayMerchantId === filters.gateway);
  const currencyMatches = filters.currency === ALL_FILTER ||
    event.currency === filters.currency;
  const accountMatches = filters.account === ALL_FILTER ||
    accountIdFrom(event) === filters.account;
  return gatewayMatches && currencyMatches && accountMatches;
}

// What kind of record an event is, and whether it is a live payment that the
// page may act on. Used by the operation rules and the row heading.
function recordFacts(event, { sample, currentGateway, activeAccountIds, accountId }) {
  return {
    sample,
    isWebhook: event.type === 'webhook',
    isDisputeRecord: ['dispute_action', 'dispute_search'].includes(event.type),
    isTransactionRecord: ['transaction', 'transaction_action'].includes(event.type),
    isRootTransaction: event.type === 'transaction' && !event.relatedEventId,
    isCurrentGateway: Boolean(
      currentGateway && event.gatewayMerchantId === currentGateway
    ),
    // A charge taken from a saved card (one-off or a later cycle) is linked to
    // its recurring payment. Activity cannot act on it, so it names the Control
    // Panel as the place to refund or void it.
    savedCardCharge: event.type === 'transaction' && Boolean(event.relatedEventId),
    accountActive: activeAccountIds.has(accountId),
  };
}

function canOperate(event, facts) {
  return Boolean(
    !facts.sample &&
    facts.isRootTransaction &&
    facts.isCurrentGateway &&
    event.verified === true &&
    event.braintreeId &&
    facts.accountActive
  );
}

function operationHeading(facts, operable) {
  if (operable) return 'Live transaction controls';
  return facts.isTransactionRecord && !facts.sample
    ? 'Transaction details'
    : 'Recorded event';
}

// Why a row has no live controls, in the order the presenter would ask.
function operationReason(event, facts, operable) {
  if (operable) return 'Checking live Braintree status…';
  if (facts.sample) {
    return 'Sample records are made for this demo only and do not exist in Braintree, so there are no live controls for them.';
  }
  if (facts.isDisputeRecord) {
    return 'Dispute records are evidence only here. Respond to disputes from the Disputes page.';
  }
  if (facts.isWebhook) return 'Signed webhooks are evidence only. There are no live controls for them.';
  if (event.type === ROUTE_DECISION_TYPE) {
    return 'This route decision is a record only. Use Run a payment for any next step.';
  }
  if (!facts.isTransactionRecord) {
    return 'This saved method or subscription record is a record only. Use Run a payment for any next step.';
  }
  if (facts.savedCardCharge) return SAVED_CARD_CHARGE_REASON;
  if (!facts.isRootTransaction) return 'Only original transaction rows can be operated on.';
  if (!facts.isCurrentGateway) return 'Historical and legacy gateway events are read-only.';
  if (!facts.accountActive) {
    return 'This account is no longer in use, so this payment is read-only.';
  }
  return 'The original route was not verified.';
}

function controlPanelUrlFor(event, sample) {
  if (sample) return null;
  if (event.type === 'subscription' || event.type === 'subscription_action') {
    return buildSandboxSubscriptionUrl(event.gatewayMerchantId, event.subscriptionId);
  }
  return buildSandboxTransactionUrl(event.gatewayMerchantId, event.braintreeId);
}

// A later action's row is named for what it did; its context is the payment.
function rowTitles(event, scenarioLabel, paymentMethod) {
  const actionTitle = event.type === 'transaction_action'
    ? ACTION_ROW_TITLES[event.action]
    : undefined;
  return {
    rowTitle: actionTitle || scenarioLabel,
    rowContext: actionTitle ? scenarioLabel : paymentMethod,
  };
}

function statusFields(event, statusRaw) {
  const tone = statusTone(statusRaw);
  return {
    statusLabel: statusLabelForRow(event, statusRaw),
    statusTone: tone,
    statusIcon: TONE_ICONS[tone],
  };
}

function verificationFields(event, statusRaw) {
  const tone = accountCheckTone(event.verified, statusTone(statusRaw));
  return {
    verificationLabel: accountCheckLabel(event.verified),
    verificationTone: tone,
    verificationIcon: TONE_ICONS[tone],
  };
}

function threeDSecureFields(event, threeDSecure) {
  return {
    threeDSecureLabel: threeDSecure.label,
    threeDSecureRecorded: threeDSecure.label !== 'Not recorded',
    threeDSecureClass: threeDSecure.className,
    threeDSecureToneClass: `is-${threeDSecureTone(event, threeDSecure)}`,
    threeDSecureShortLabel: threeDSecureShortLabel(threeDSecure.label, threeDSecure.className),
  };
}

// The status a row shows: the latest successful action on a payment, else the
// status the event recorded.
function rowStatusRaw(event, currentStates) {
  const currentRaw = event.type === 'transaction' ? currentStates.get(event.id) : null;
  return currentRaw || eventStatus(event) || event.outcome || null;
}

function activityRow(event, context) {
  const accountId = accountIdFrom(event);
  const account = labelForAccount(accountId, context.accountMap);
  const sample = isSampleRecord(event);
  const facts = recordFacts(event, {
    sample,
    currentGateway: context.currentGateway,
    activeAccountIds: context.activeAccountIds,
    accountId,
  });
  const operable = canOperate(event, facts);
  const statusRaw = rowStatusRaw(event, context.currentStates);
  const scenarioLabel = scenarioLabelFor(event, context.presetTitles);
  const paymentMethod = paymentMethodLabel(event.paymentMethodType);
  const threeDSecure = threeDSecureSummary(event);
  const controlPanelUrl = controlPanelUrlFor(event, sample);

  return {
    ...event,
    timestampLabel: displayTimestamp(event.timestamp, event.timestamp || 'Unknown time'),
    amountLabel: displayAmount(event),
    scenarioLabel,
    ...rowTitles(event, scenarioLabel, paymentMethod),
    scenarioId: event.scenarioId || null,
    webhookExplanation: explainWebhookKind(event.webhookKind),
    categoryLabel: CATEGORY_BY_TYPE.get(event.type) || 'Activity',
    accountLabel: account.label,
    paymentMethodLabel: paymentMethod,
    ...statusFields(event, statusRaw),
    ...verificationFields(event, statusRaw),
    ...threeDSecureFields(event, threeDSecure),
    canOperate: operable,
    operationHeading: operationHeading(facts, operable),
    operationReason: operationReason(event, facts, operable),
    isFollowUp: Boolean(event.relatedEventId),
    controlPanelUrl,
    // The one read-only charge whose refund or void happens in the Control
    // Panel. Its link is shown on the page.
    controlPanelOnly: Boolean(facts.savedCardCharge && !sample && controlPanelUrl),
  };
}

function currencyOptionsFor(currencies, currencyFilter) {
  return [
    option(ALL_FILTER, 'All currencies', currencyFilter),
    ...currencies.map((currency) => option(currency, currency, currencyFilter)),
  ];
}

// Two accounts with the same name get their currency after the name, so the
// presenter can tell them apart.
function accountOptionsFor(accountIds, accountMap, accountFilter) {
  const accountLabelCounts = new Map();
  for (const accountId of accountIds) {
    const label = labelForAccount(accountId, accountMap).label;
    accountLabelCounts.set(label, (accountLabelCounts.get(label) || 0) + 1);
  }
  return [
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
}

// Only route decisions exist and the presenter chose no filter: nothing was
// filtered out, so the empty state must not say it was.
function hiddenRoutesOnlyFor({ inView, hiddenCount, filters }) {
  const filtersApplied = filters.currency !== ALL_FILTER ||
    filters.account !== ALL_FILTER ||
    filters.gateway !== filters.defaultGateway;
  return inView.length === 0 && hiddenCount > 0 && !filtersApplied;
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
  const filters = selectedFilters(query, allEvents, currentGateway);

  const inView = allEvents.filter((event) => viewIncludes(filters.view, event));
  const hiddenCount = allEvents.length - inView.length;
  const filtered = inView.filter((event) => eventMatchesFilters(event, filters));

  const context = {
    accountMap,
    currentGateway,
    activeAccountIds: new Set(
      accounts
        .filter((account) => account.status === 'active')
        .map((account) => account.merchantAccountId)
    ),
    currentStates: currentStateByPayment(allEvents),
    presetTitles,
  };
  // Newest first: the events arrive oldest first.
  const rows = filtered.reverse().map((event) => activityRow(event, context));

  return {
    title: 'Activity',
    catalogAvailable: state.status === 'ok',
    selectedView: filters.view,
    selectedGateway: filters.gateway,
    selectedCurrency: filters.currency,
    selectedAccount: filters.account,
    currencyOptions: currencyOptionsFor(filters.currencies, filters.currency),
    accountOptions: accountOptionsFor(filters.accountIds, accountMap, filters.account),
    rows,
    hasRows: rows.length > 0,
    nothingRecorded: allEvents.length === 0,
    visibleCount: rows.length,
    totalCount: inView.length,
    // The count says "of N" only when the filters hide rows from the view.
    filtersHideRows: filtered.length < inView.length,
    entryNoun: inView.length === 1 ? 'entry' : 'entries',
    hiddenCount,
    hiddenRoutesOnly: hiddenRoutesOnlyFor({ inView, hiddenCount, filters }),
  };
}

module.exports = {
  ALL_FILTER,
  LEGACY_FILTER,
  VIEW_ALL,
  VIEW_PAYMENTS,
  buildActivityViewModel,
};
