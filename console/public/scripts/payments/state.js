/*
 * The payment runner's shared state on /demo/payments: the element references,
 * the label maps, the one mutable state object and the small readers and writers
 * the other runner scripts use. Loaded by console/views/payments.hbs after
 * narration.js, expected-returned.js and card-copy.js, and before the other
 * runner scripts. It creates window.MerchantDemo.paymentRunner, the
 * namespace each later script adds its functions to.
 */
(() => {
  'use strict';

  const demo = window.MerchantDemo;
  // The shared wording and liability rule, loaded by console/head before this script.
  const MerchantLabels = window.MerchantLabels;
  // Loaded before this script: the narration steps and the expected-and-returned table.
  const runner = (demo.paymentRunner = {});
  runner.narration = demo.narration;
  runner.expectedReturned = demo.expectedReturned;
  const sharedRequestJson = demo.requestJson;

  runner.elements = {
    form: document.querySelector('#demo-payment-form'),
    scenarioId: document.querySelector('#scenario-id'),
    paymentTypeOptions: Array.from(document.querySelectorAll('input[name="paymentType"]')),
    currency: document.querySelector('#currency'),
    expectedOutcome: document.querySelector('#expected-outcome'),
    recurringModel: document.querySelector('#recurring-model'),
    recurringOptions: document.querySelector('#recurring-options'),
    planField: document.querySelector('#plan-field'),
    planId: document.querySelector('#plan-id'),
    planAvailability: document.querySelector('#plan-availability'),
    merchantManagedCopy: document.querySelector('#merchant-managed-copy'),
    braintreeSubscriptionCopy: document.querySelector('#braintree-subscription-copy'),
    recurringAvailability: document.querySelector('#recurring-availability'),
    amount: document.querySelector('#amount'),
    currencyPrefix: document.querySelector('#currency-prefix'),
    demoRate: document.querySelector('#demo-rate'),
    presetSummary: document.querySelector('#preset-summary'),
    presetChip: document.querySelector('#preset-chip'),
    fxGuidance: document.querySelector('.amount-guidance-fx'),
    presets: Array.from(document.querySelectorAll('.scenario-preset')),
    refreshButtons: Array.from(document.querySelectorAll('[data-catalog-refresh]')),
    refreshStatuses: Array.from(document.querySelectorAll('[data-refresh-status]')),
    staleCatalogContent: Array.from(
      document.querySelectorAll('[data-catalog-stale-content]')
    ),
    previewButton: document.querySelector('#preview-route'),
    runButton: document.querySelector('#run-payment'),
    runButtonLabel: document.querySelector('#run-payment-label'),
    paymentMethodChooser: document.querySelector('#payment-method-chooser'),
    paymentMethodCard: document.querySelector('#payment-method-card'),
    paymentMethodPayPal: document.querySelector('#payment-method-paypal'),
    paymentMethodCardOption: document.querySelector('#payment-method-card-option'),
    paymentMethodPayPalOption: document.querySelector('#payment-method-paypal-option'),
    cardFields: document.querySelector('#card-fields'),
    cardHint: document.querySelector('#sandbox-card-hint'),
    disputeCardHint: document.querySelector('#dispute-card-hint'),
    regulationCopy: document.querySelector('#regulation-environment-copy'),
    threeDSecurePanel: document.querySelector('#three-d-secure-panel'),
    threeDSecurePolicyBadge: document.querySelector('#three-d-secure-policy-badge'),
    threeDSecurePolicyCopy: document.querySelector('#three-d-secure-policy-copy'),
    threeDSecureScenarios: document.querySelector('#three-d-secure-scenarios'),
    threeDSecureScenarioOptions: Array.from(
      document.querySelectorAll('input[name="threeDSecureScenario"]')
    ),
    threeDSecureCardCopy: document.querySelector('#three-d-secure-card-copy'),
    threeDSecureCardNumber: document.querySelector('#three-d-secure-card-number'),
    threeDSecureStatus: document.querySelector('#three-d-secure-status'),
    paypalFields: document.querySelector('#paypal-fields'),
    paypalActions: document.querySelector('#paypal-actions'),
    paypalButton: document.querySelector('#paypal-button'),
    paypalPaylaterButton: document.querySelector('#paypal-paylater-button'),
    paypalMessages: document.querySelector('#paypal-messages'),
    paypalFlowCopy: document.querySelector('#paypal-flow-copy'),
    checkoutStatus: document.querySelector('#checkout-status'),
    recurringNotice: document.querySelector('#recurring-notice'),
    recurringNoticeCopy: document.querySelector('#recurring-notice-copy'),
    noRouteNotice: document.querySelector('#no-route-notice'),
    recurringActions: document.querySelector('#recurring-actions'),
    recurringActionStatus: document.querySelector('#recurring-action-status'),
    nextCycleButton: document.querySelector('#run-next-cycle'),
    vaultOneTimeButton: document.querySelector('#run-vault-one-time'),
    refreshSubscriptionButton: document.querySelector('#refresh-subscription'),
    cancelSubscriptionButton: document.querySelector('#cancel-subscription'),
    inspectorState: document.querySelector('#inspector-state'),
    inspectorStateGlyph: document.querySelector('#inspector-state-glyph'),
    intentSummary: document.querySelector('#intent-summary'),
    accountSummary: document.querySelector('#account-summary'),
    routeReason: document.querySelector('#route-reason'),
    nextStep: document.querySelector('#next-step'),
    nextStepCopy: document.querySelector('#next-step-copy'),
    nextStepLink: document.querySelector('#next-step-link'),
    nextStepSecondaryLink: document.querySelector('#next-step-secondary-link'),
    verificationCard: document.querySelector('#verification-card'),
    verificationIcon: document.querySelector('#verification-icon'),
    verificationTitle: document.querySelector('#verification-title'),
    verificationCopy: document.querySelector('#verification-copy'),
    proofPlaceholder: document.querySelector('#proof-placeholder'),
    recurringNextLink: document.querySelector('#recurring-next-link'),
    recurringProof: document.querySelector('#recurring-proof'),
    recurringModelProof: document.querySelector('#recurring-model-proof'),
    transactionSourceProof: document.querySelector('#transaction-source-proof'),
    controlPanelLink: document.querySelector('#control-panel-link'),
    controlPanelLinkLabel: document.querySelector('#control-panel-link-label'),
  };
  const { elements } = runner;

  // Read once at load: the page's first state decides whether payments start enabled.
  runner.catalogAvailableAtLoad = document.body?.dataset.catalogAvailable === 'true';

  // Every label map comes from the shared module, so the words match the server and Activity.
  runner.labels = Object.freeze({
    paymentType: MerchantLabels.PAYMENT_TYPE_LABELS,
    transactionMode: MerchantLabels.TRANSACTION_MODE_LABELS,
    expectedOutcome: MerchantLabels.OUTCOME_LABELS,
    recurringModel: MerchantLabels.RECURRING_MODEL_LABELS,
    transactionSource: MerchantLabels.TRANSACTION_SOURCE_LABELS,
    paymentMethod: MerchantLabels.PAYMENT_METHOD_LABELS,
  });

  runner.constants = Object.freeze({
    paymentMethodCardId: 'card',
    paymentMethodPayPalId: 'paypal',
  });
  const { paymentMethodCardId, paymentMethodPayPalId } = runner.constants;

  // The glyph is a sibling, so setting the label text never removes it.
  const INSPECTOR_GLYPHS = Object.freeze({ blocked: '✕', verified: '✓' });

  // Everything the runner changes as the presenter works. Only the scripts of
  // this runner read or write it, through runner.state.
  runner.state = {
    hostedFieldsInstance: null,
    threeDSecureInstance: null,
    paypalCheckoutInstance: null,
    // One entry per paypal.Buttons rendered (PayPal, and Pay Later on checkout).
    paypalButtonInstances: [],
    paypalSdkConfigurationKey: null,
    // The paypal namespace and flow of the current setup; null when none is live.
    paypalCurrentSetup: null,
    // The Pay Later message under the buttons, and a token that drops stale renders.
    paypalMessagesToken: 0,
    paypalSdkCache: new Map(),
    paymentSetupLifecycle: Promise.resolve(),
    paymentSetupReady: false,
    paymentMethodRouteReady: false,
    availablePaymentMethods: new Set([paymentMethodCardId]),
    previewGeneration: 0,
    paymentRunning: false,
    freshPreviewRequired: false,
    // The last route check failed, so "Check again" stays available.
    previewFailed: false,
    catalogUnavailable: !runner.catalogAvailableAtLoad,
    currentRecurringEventId: null,
    recurringActionRunning: false,
    recurringStartCompleted: false,
    disputeScenarioSelected: false,
    // The charge mode: set by the chosen preset (there is no control for it on the page).
    transactionMode: 'submit_for_settlement',
    // An optional bank check is switched off only when its setup fails.
    optionalBankCheckOff: false,
    completedPaymentMethod: null,
    threeDSecurePolicy: null,
    // Whether the bank check on the current attempt moved liability to the bank.
    bankCheckLiabilityShifted: false,
    // The Data Collector for the payment's client. Its deviceData travels with a
    // payment request and is never stored or displayed.
    dataCollectorInstance: null,
    // The routed merchant account, used to request Authentication Insight.
    routedMerchantAccountId: null,
    // The saved payment method of the recurring record on screen.
    recurringVaultMethod: null,
    // The merchant account the recurring record was first charged on, so a
    // one-off charge can be compared with it.
    recurringAccount: null,
  };
  const { state } = runner;

  function selectedPaymentMethod() {
    return elements.paymentMethodPayPal?.checked
      ? paymentMethodPayPalId
      : paymentMethodCardId;
  }

  function isPayPalSelected() {
    return selectedPaymentMethod() === paymentMethodPayPalId;
  }

  // Every outcome label in the runner goes through here, so PayPal's words stay in one place.
  function outcomeLabelFor(outcome, paymentMethod = selectedPaymentMethod()) {
    return MerchantLabels.outcomeLabel(outcome, paymentMethod);
  }

  // Sandbox only: the server sets this from the Sandbox check; empty otherwise.
  function paypalBuyerCountry() {
    return elements.form?.dataset?.buyerCountry || '';
  }

  function currentIntent() {
    return {
      scenarioId: elements.scenarioId.value,
      currency: elements.currency.value,
      paymentType: currentPaymentType(),
      amount: elements.amount.value,
      transactionMode: state.transactionMode,
      expectedOutcome: elements.expectedOutcome.value,
      paymentMethod: selectedPaymentMethod(),
    };
  }

  // One-time or recurring, chosen by the segmented radios in the payment form.
  function currentPaymentType() {
    const selected = elements.paymentTypeOptions.find((option) => option.checked);
    return selected ? selected.value : 'one_time';
  }

  function setPaymentType(value) {
    for (const option of elements.paymentTypeOptions) {
      option.checked = option.value === value;
    }
  }

  function isRecurringIntent() {
    return currentPaymentType() === 'recurring';
  }

  function isSubscriptionModel() {
    return isRecurringIntent() &&
      elements.recurringModel?.value === 'braintree_subscription';
  }

  // The console's JSON call, reshaped so this runner reads data and ok.
  async function requestJson(url, options = {}) {
    const { response, payload, readable } = await sharedRequestJson(url, options);
    return { ok: response.ok, status: response.status, data: payload, readable };
  }

  function postJson(url, body) {
    return requestJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function setInspectorState(label, inspectorState) {
    elements.inspectorState.textContent = label;
    elements.inspectorState.className = `inspector-state is-${inspectorState}`;
    if (elements.inspectorStateGlyph) {
      elements.inspectorStateGlyph.textContent = INSPECTOR_GLYPHS[inspectorState] || '';
      elements.inspectorStateGlyph.className = `status-glyph is-${inspectorState}`;
    }
  }

  function setCheckoutStatus(message, dataState = 'neutral') {
    elements.checkoutStatus.textContent = message;
    elements.checkoutStatus.dataset.state = dataState;
  }

  function setThreeDSecureStatus(message, dataState = 'ready') {
    if (!elements.threeDSecureStatus) return;
    elements.threeDSecureStatus.textContent = message;
    elements.threeDSecureStatus.dataset.state = dataState;
    if (elements.threeDSecurePanel) {
      if (dataState === 'authenticating') {
        elements.threeDSecurePanel.setAttribute('aria-busy', 'true');
      } else {
        elements.threeDSecurePanel.removeAttribute('aria-busy');
      }
    }
  }

  // "Check again" is shown only when a fresh check is required or the last check failed.
  function syncPreviewButton() {
    if (!elements.previewButton) return;
    elements.previewButton.hidden = state.catalogUnavailable || !(state.freshPreviewRequired || state.previewFailed);
  }

  function setFreshPreviewRequired(required) {
    state.freshPreviewRequired = required;
    syncPreviewButton();
  }

  // The warning shown when Braintree acted but the demo could not save its record.
  function auditWarningFor(payload) {
    if (payload.audit?.persisted !== false) return null;
    return payload.audit.warning || 'This payment reached Braintree, but this demo could not save its record.';
  }

  Object.assign(runner, {
    auditWarningFor,
    selectedPaymentMethod,
    isPayPalSelected,
    outcomeLabelFor,
    paypalBuyerCountry,
    currentIntent,
    currentPaymentType,
    setPaymentType,
    isRecurringIntent,
    isSubscriptionModel,
    requestJson,
    postJson,
    setInspectorState,
    setCheckoutStatus,
    setThreeDSecureStatus,
    syncPreviewButton,
    setFreshPreviewRequired,
  });
})();
