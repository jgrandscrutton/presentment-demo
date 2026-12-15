'use strict';

(() => {
  // The shared wording and liability rule, loaded by console/head before this script.
  const MerchantLabels = window.MerchantLabels;
  const form = document.querySelector('#demo-payment-form');
  if (!form) {
    return;
  }

  const elements = {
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
    narrationPanel: document.querySelector('#payment-narration'),
    narrationSteps: document.querySelector('#narration-steps'),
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
    standardCardNumber: document.querySelector('#standard-card-number'),
    disputeCardNumber: document.querySelector('#dispute-card-number'),
    copyStandardCardButton: document.querySelector('#copy-standard-card'),
    copyDisputeCardButton: document.querySelector('#copy-dispute-card'),
    copyThreeDSecureCardButton: document.querySelector('#copy-three-d-secure-card'),
    regulationCopy: document.querySelector('#regulation-environment-copy'),
    copyStatus: document.querySelector('#copy-status'),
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
    expectedReturned: document.querySelector('#expected-returned'),
    expectedReturnedSummary: document.querySelector('#expected-returned-summary'),
    expectedReturnedRows: document.querySelector('#expected-returned-rows'),
    proofPlaceholder: document.querySelector('#proof-placeholder'),
    recurringNextLink: document.querySelector('#recurring-next-link'),
    recurringProof: document.querySelector('#recurring-proof'),
    recurringModelProof: document.querySelector('#recurring-model-proof'),
    transactionSourceProof: document.querySelector('#transaction-source-proof'),
    controlPanelLink: document.querySelector('#control-panel-link'),
    controlPanelLinkLabel: document.querySelector('#control-panel-link-label'),
  };

  const catalogAvailableAtLoad = document.body?.dataset.catalogAvailable === 'true';

  // Every label map comes from the shared module, so the words match the server and Activity.
  const paymentTypeLabels = MerchantLabels.PAYMENT_TYPE_LABELS;
  const transactionModeLabels = MerchantLabels.TRANSACTION_MODE_LABELS;
  const expectedOutcomeLabels = MerchantLabels.OUTCOME_LABELS;
  const recurringModelLabels = MerchantLabels.RECURRING_MODEL_LABELS;

  const transactionSourceLabels = {
    recurring_first: 'First payment of a recurring series, with the customer present',
    recurring: 'Repeat recurring charge, without the customer present',
    one_time_from_vault: 'One-off charge using the saved card',
  };

  const paymentMethodCardId = 'card';
  const paymentMethodPayPalId = 'paypal';

  const paymentMethodLabels = MerchantLabels.PAYMENT_METHOD_LABELS;

  const threeDSecureScenarios = Object.freeze({
    frictionless: Object.freeze({
      cardNumber: '4000 0000 0000 2701',
      label: 'No challenge',
    }),
    challenge: Object.freeze({
      cardNumber: '4000 0000 0000 2503',
      label: 'Bank challenge',
    }),
    failed: Object.freeze({
      cardNumber: '4000 0000 0000 2925',
      label: 'Failed bank check',
    }),
  });
  const standardSandboxCardNumber = '4111 1111 1111 1111';
  const disputeSandboxCardNumber = '4023 8984 9398 8028';
  // Braintree Authentication Insight regulationEnvironment values, said as Braintree's
  // own result. They inform only: the account's setting decides whether the bank check runs.
  const regulationLabels = Object.freeze({
    psd2: 'Authentication Insight: Braintree expects strong customer authentication rules to apply to this card payment.',
    unregulated: 'Authentication Insight: Braintree does not expect strong customer authentication rules to apply to this card payment.',
    unavailable: 'Authentication Insight: Braintree could not tell whether strong customer authentication rules apply to this card payment.',
  });
  const regulationNotReported =
    'Authentication Insight: Braintree did not report whether strong customer authentication rules apply to this card payment.';
  const copyButtonLabel = 'Copy card number';
  const copiedLabel = 'Copied';
  const settledStatuses = ['settled', 'settling', 'submitted_for_settlement'];

  let hostedFieldsInstance = null;
  let threeDSecureInstance = null;
  let paypalCheckoutInstance = null;
  // One entry per paypal.Buttons rendered (PayPal, and Pay Later on checkout).
  let paypalButtonInstances = [];
  let paypalSdkConfigurationKey = null;
  // The paypal namespace and flow of the current setup; null when none is live.
  let paypalCurrentSetup = null;
  // The Pay Later message under the buttons, and a token that drops stale renders.
  let paypalMessagesToken = 0;
  const paypalSdkCache = new Map();
  let paymentSetupLifecycle = Promise.resolve();
  let paymentSetupReady = false;
  let paymentMethodRouteReady = false;
  let availablePaymentMethods = new Set(['card']);
  let previewGeneration = 0;
  let paymentRunning = false;
  let freshPreviewRequired = false;
  // The last route check failed, so "Check again" stays available.
  let previewFailed = false;
  let catalogUnavailable = !catalogAvailableAtLoad;
  let currentRecurringEventId = null;
  let recurringActionRunning = false;
  let recurringStartCompleted = false;
  let disputeScenarioSelected = false;
  // The charge mode: set by the chosen preset (there is no control for it on the page).
  let transactionMode = 'submit_for_settlement';
  // An optional bank check is switched off only when its setup fails.
  let optionalBankCheckOff = false;
  let completedPaymentMethod = null;
  let threeDSecurePolicy = null;
  // Whether the bank check on the current attempt moved liability to the bank.
  let bankCheckLiabilityShifted = false;
  // The Data Collector for the payment's client. Its deviceData travels with a
  // payment request and is never stored or displayed.
  let dataCollectorInstance = null;
  // The routed merchant account, used to request Authentication Insight.
  let routedMerchantAccountId = null;
  // The saved payment method of the recurring record on screen.
  let recurringVaultMethod = null;
  // The merchant account the recurring record was first charged on, so a
  // one-off charge can be compared with it.
  let recurringAccount = null;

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
    return form?.dataset?.buyerCountry || '';
  }

  function normalizeThreeDSecurePolicy(value) {
    return value === 'required' || value === 'optional' ? value : null;
  }

  function selectedThreeDSecureScenario() {
    const selected = elements.threeDSecureScenarioOptions.find(
      (option) => option.checked
    );
    return selected?.value && threeDSecureScenarios[selected.value]
      ? selected.value
      : 'frictionless';
  }

  function setThreeDSecureStatus(message, state = 'ready') {
    if (!elements.threeDSecureStatus) return;
    elements.threeDSecureStatus.textContent = message;
    elements.threeDSecureStatus.dataset.state = state;
    if (elements.threeDSecurePanel) {
      if (state === 'authenticating') {
        elements.threeDSecurePanel.setAttribute('aria-busy', 'true');
      } else {
        elements.threeDSecurePanel.removeAttribute('aria-busy');
      }
    }
  }

  // Dispute presets run without a bank check of their own.
  function readyBankCheckMessage() {
    if (disputeScenarioSelected) {
      return 'No bank check on this test.';
    }
    if (threeDSecurePolicy === 'required') {
      return 'Ready. The bank check must pass before the payment is sent.';
    }
    return optionalBankCheckOff
      ? 'Bank check off for this payment.'
      : 'Ready. The bank check runs when you pay.';
  }

  function useThreeDSecureForCard() {
    if (
      isPayPalSelected() ||
      !threeDSecurePolicy ||
      disputeScenarioSelected
    ) {
      return false;
    }
    return threeDSecurePolicy === 'required' || !optionalBankCheckOff;
  }

  function refreshThreeDSecureScenarioHint() {
    const scenario = threeDSecureScenarios[selectedThreeDSecureScenario()];
    if (elements.threeDSecureCardNumber) {
      elements.threeDSecureCardNumber.textContent = scenario.cardNumber;
    }
    if (typeof hostedFieldsInstance?.setAttribute === 'function') {
      const placeholder = cardNumberPlaceholder(scenario);
      try {
        hostedFieldsInstance.setAttribute(
          {
            field: 'number',
            attribute: 'placeholder',
            value: placeholder,
          },
          () => undefined
        );
      } catch {
        // The visible Sandbox guidance remains available if the iframe cannot update.
      }
    }
  }

  // The card number the hosted number field shows as its placeholder.
  function cardNumberPlaceholder(scenario = threeDSecureScenarios[selectedThreeDSecureScenario()]) {
    if (disputeScenarioSelected) return disputeSandboxCardNumber;
    return useThreeDSecureForCard() ? scenario.cardNumber : standardSandboxCardNumber;
  }

  function updateThreeDSecurePresentation() {
    if (!elements.threeDSecurePanel) return;
    const visible = Boolean(
      paymentMethodRouteReady &&
      !isPayPalSelected() &&
      threeDSecurePolicy &&
      !disputeScenarioSelected
    );
    elements.threeDSecurePanel.hidden = !visible;
    if (!visible) return;

    const required = threeDSecurePolicy === 'required';
    if (elements.threeDSecurePolicyBadge) {
      elements.threeDSecurePolicyBadge.textContent = required
        ? 'Required on this account'
        : 'Optional on this account';
      elements.threeDSecurePolicyBadge.className =
        `three-d-secure-policy-badge ${required ? 'is-required' : 'is-optional'}`;
    }
    // A required check says what it means; an optional one says nothing more than the badge.
    if (elements.threeDSecurePolicyCopy) {
      elements.threeDSecurePolicyCopy.textContent = required
        ? 'This account requires the bank check, so the payment only goes ahead if the bank confirms the customer.'
        : '';
      elements.threeDSecurePolicyCopy.hidden = !required;
    }
    if (required) optionalBankCheckOff = false;
    if (elements.threeDSecureScenarios) {
      elements.threeDSecureScenarios.disabled =
        paymentRunning || !useThreeDSecureForCard() || !threeDSecureInstance;
    }
    if (elements.threeDSecureCardCopy) {
      elements.threeDSecureCardCopy.hidden = !useThreeDSecureForCard();
    }
    refreshThreeDSecureScenarioHint();
  }

  function currentIntent() {
    return {
      scenarioId: elements.scenarioId.value,
      currency: elements.currency.value,
      paymentType: currentPaymentType(),
      amount: elements.amount.value,
      transactionMode,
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

  // The line under "Payment details" describes the selected preset in full, with
  // its one exception chip. With no preset (a manual choice) it shows the default.
  const DEFAULT_PRESET_SUMMARY = 'Routing picks the merchant account automatically.';

  function setPresetSummary(subtitle = '', chip = '') {
    if (elements.presetSummary) {
      elements.presetSummary.textContent = subtitle || DEFAULT_PRESET_SUMMARY;
    }
    if (elements.presetChip) {
      elements.presetChip.textContent = chip || '';
      elements.presetChip.hidden = !chip;
    }
  }

  function isSubscriptionModel() {
    return isRecurringIntent() &&
      elements.recurringModel?.value === 'braintree_subscription';
  }

  function selectedPlanAvailable() {
    return !isSubscriptionModel() || Boolean(elements.planId?.value);
  }

  function cardSubscriptionUnavailable() {
    return isRecurringIntent() && !isPayPalSelected() && threeDSecurePolicy === 'required';
  }

  function cardSubscriptionBlocked() {
    return isSubscriptionModel() && cardSubscriptionUnavailable();
  }

  function cardSubscriptionMessage() {
    const alternative = availablePaymentMethods.has(paymentMethodPayPalId)
      ? 'Choose "You run the billing schedule", or pay with PayPal.'
      : 'Choose "You run the billing schedule" instead.';
    return `Braintree Subscriptions can't take cards on this account, because every card payment needs a bank check. ${alternative}`;
  }

  function confirmAuthorizationRoute(preview, authorization) {
    const expected = preview.route;
    const actual = authorization.route;
    const method = selectedPaymentMethod();
    const policy = normalizeThreeDSecurePolicy(expected?.account?.threeDSecurePolicy);
    const matches = expected?.matched === true && actual?.matched === true &&
      typeof expected.account?.merchantAccountId === 'string' &&
      expected.account.merchantAccountId.length > 0 &&
      actual.account?.merchantAccountId === expected.account.merchantAccountId &&
      actual.intent?.currency === expected.intent?.currency &&
      actual.intent?.paymentType === expected.intent?.paymentType &&
      actual.intent?.currency === elements.currency.value &&
      actual.intent?.paymentType === currentPaymentType() &&
      policy !== null && normalizeThreeDSecurePolicy(actual.account?.threeDSecurePolicy) === policy &&
      authorization.request?.paymentMethod === method &&
      Array.isArray(actual.account?.paymentMethods) && actual.account.paymentMethods.includes(method);
    if (matches) return true;

    setFreshPreviewRequired(true);
    setPaymentSetupAvailability(false);
    setInspectorState('Check again', 'blocked');
    setCheckoutStatus(
      'The account or bank-check rules changed since this payment was checked, so nothing was sent. Check the payment again before continuing.',
      'blocked'
    );
    return false;
  }

  function recurringStartRequest(nonce, intent = currentIntent()) {
    const deviceData = deviceDataForPayment();
    return {
      ...intent,
      recurringModel: elements.recurringModel?.value || 'merchant_managed',
      planId: isSubscriptionModel() ? elements.planId?.value || null : null,
      nonce,
      ...(deviceData ? { deviceData } : {}),
    };
  }

  async function requestJson(url, options = {}) {
    const response = await fetch(url, options);

    let data;
    let readable = true;
    try {
      data = await response.json();
    } catch {
      readable = false;
      data = {
        success: false,
        error: { message: 'The server returned an unreadable response.' },
      };
    }

    return { ok: response.ok, status: response.status, data, readable };
  }

  function postJson(url, body) {
    return requestJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  // The glyph is a sibling, so setting the label text never removes it.
  const INSPECTOR_GLYPHS = Object.freeze({ blocked: '✕', verified: '✓' });

  function setInspectorState(label, state) {
    elements.inspectorState.textContent = label;
    elements.inspectorState.className = `inspector-state is-${state}`;
    if (elements.inspectorStateGlyph) {
      elements.inspectorStateGlyph.textContent = INSPECTOR_GLYPHS[state] || '';
      elements.inspectorStateGlyph.className = `status-glyph is-${state}`;
    }
  }

  function setCheckoutStatus(message, state = 'neutral') {
    elements.checkoutStatus.textContent = message;
    elements.checkoutStatus.dataset.state = state;
  }

  // "Check again" is shown only when a fresh check is required or the last check failed.
  function syncPreviewButton() {
    if (!elements.previewButton) return;
    elements.previewButton.hidden = catalogUnavailable || !(freshPreviewRequired || previewFailed);
  }

  function setFreshPreviewRequired(required) {
    freshPreviewRequired = required;
    syncPreviewButton();
  }

  function updatePresetAvailability(disabled = catalogUnavailable || paymentRunning) {
    for (const preset of elements.presets) {
      const switchesToCard = isPayPalSelected() && preset.dataset.paymentMethod !== paymentMethodPayPalId;
      const usesCardTrigger = presetUsesCardTrigger(preset);
      preset.disabled = disabled;
      if (switchesToCard) {
        const label = preset.textContent.replace(/\s+/g, ' ').trim();
        preset.setAttribute(
          'aria-label',
          usesCardTrigger
            ? `${label}. Selecting this payment switches the payment method to Card because it uses a test card trigger.`
            : `${label}. Selecting this payment switches the payment method to Card while its route is checked.`
        );
      } else {
        preset.removeAttribute('aria-label');
      }
    }
  }

  // The select's own option text follows the chosen method (card or PayPal).
  function refreshExpectedOutcomeLabels() {
    for (const option of elements.expectedOutcome?.options || []) {
      if (expectedOutcomeLabels[option.value]) {
        option.textContent = outcomeLabelFor(option.value);
      }
    }
  }

  function refreshPaymentMethodPresentation() {
    const paypalSelected = isPayPalSelected();
    // The form's method drives the CSS that shows "Simulate the result" in Business for PayPal.
    form.dataset.paymentMethod = paypalSelected ? 'paypal' : 'card';
    refreshExpectedOutcomeLabels();
    const subscriptionBlocked = cardSubscriptionBlocked();
    const cardReady = paymentSetupReady && !paypalSelected && !subscriptionBlocked;
    const paymentActionAvailable =
      paymentSetupReady &&
      !paymentRunning &&
      !freshPreviewRequired &&
      !(isRecurringIntent() && recurringStartCompleted) &&
      selectedPlanAvailable() && !subscriptionBlocked;

    const subscriptionOption = Array.from(elements.recurringModel?.options || [])
      .find((option) => option.value === 'braintree_subscription');
    if (subscriptionOption) subscriptionOption.disabled = cardSubscriptionUnavailable();
    if (elements.recurringAvailability) {
      elements.recurringAvailability.hidden = !cardSubscriptionUnavailable();
      elements.recurringAvailability.textContent = cardSubscriptionUnavailable()
        ? cardSubscriptionMessage()
        : '';
    }

    if (elements.paymentMethodCardOption) {
      elements.paymentMethodCardOption.hidden = !availablePaymentMethods.has('card');
      elements.paymentMethodCardOption.classList.toggle('is-selected', !paypalSelected);
    }
    if (elements.paymentMethodPayPalOption) {
      elements.paymentMethodPayPalOption.hidden =
        !availablePaymentMethods.has(paymentMethodPayPalId);
      elements.paymentMethodPayPalOption.classList.toggle('is-selected', paypalSelected);
    }
    if (elements.paymentMethodChooser) {
      elements.paymentMethodChooser.disabled =
        catalogUnavailable || paymentRunning || !paymentMethodRouteReady;
    }
    if (elements.paymentMethodCard) {
      elements.paymentMethodCard.disabled =
        !paymentMethodRouteReady || !availablePaymentMethods.has('card');
    }
    if (elements.paymentMethodPayPal) {
      elements.paymentMethodPayPal.disabled =
        !paymentMethodRouteReady ||
        !availablePaymentMethods.has(paymentMethodPayPalId);
    }

    elements.cardFields.hidden = paypalSelected;
    elements.cardFields.disabled = !cardReady;
    elements.cardFields.classList.toggle('is-disabled', !cardReady);
    if (elements.paypalFields) {
      elements.paypalFields.hidden = !paypalSelected;
    }
    if (elements.paypalActions) {
      elements.paypalActions.hidden = !paypalSelected;
      elements.paypalActions.classList.toggle(
        'is-disabled',
        paypalSelected && !paymentActionAvailable
      );
    }
    if (elements.paypalButton) {
      elements.paypalButton.setAttribute(
        'aria-disabled',
        String(!paymentActionAvailable)
      );
    }
    elements.cardHint.hidden =
      !cardReady || disputeScenarioSelected || useThreeDSecureForCard();
    if (elements.disputeCardHint) {
      elements.disputeCardHint.hidden = !cardReady || !disputeScenarioSelected;
    }
    if (elements.recurringNoticeCopy) {
      elements.recurringNoticeCopy.textContent = paypalSelected
        ? "We'll save this PayPal approval securely with Braintree, then take the first payment now. Only approved payments can start recurring billing."
        : "We'll save this card securely with Braintree, then take the first payment now. Only approved payments can start recurring billing.";
    }
    elements.runButton.hidden = paypalSelected;
    elements.runButton.disabled =
      !paymentActionAvailable;
    syncPreviewButton();
    updateThreeDSecurePresentation();
    updatePresetAvailability();
  }

  function setPaymentSetupAvailability(available) {
    paymentSetupReady = available;
    refreshPaymentMethodPresentation();
  }

  function setIntentControlsDisabled(disabled) {
    for (const option of elements.paymentTypeOptions) {
      option.disabled = disabled;
    }
    elements.currency.disabled = disabled;
    elements.expectedOutcome.disabled = disabled || isRecurringIntent();
    if (elements.recurringModel) elements.recurringModel.disabled = disabled;
    if (elements.planId) {
      elements.planId.disabled =
        disabled || !isSubscriptionModel() || !hasPlansForSelectedCurrency();
    }
    elements.amount.disabled = disabled;
    elements.previewButton.disabled = disabled;
    if (elements.paymentMethodChooser) {
      elements.paymentMethodChooser.disabled = disabled || !paymentMethodRouteReady;
    }
    updatePresetAvailability(disabled);
  }

  function selectedCurrencyOption() {
    return Array.from(elements.currency.options || []).find(
      (option) => option.value === elements.currency.value
    );
  }

  function planOptions() {
    return Array.from(elements.planId?.options || []).filter(
      (option) => typeof option.dataset?.currency === 'string'
    );
  }

  function plansForSelectedCurrency() {
    return planOptions().filter(
      (option) => option.dataset.currency === elements.currency.value
    );
  }

  function selectedPlanOption() {
    return plansForSelectedCurrency().find(
      (option) => option.value === elements.planId?.value
    ) || null;
  }

  function hasPlansForSelectedCurrency() {
    return plansForSelectedCurrency().length > 0;
  }

  function updatePlanAvailability() {
    if (!elements.planId) return;

    const matching = plansForSelectedCurrency();
    const placeholder = Array.from(elements.planId.options || []).find(
      (option) => !option.dataset?.currency
    );
    const matchingValues = new Set(matching.map((option) => option.value));
    for (const option of planOptions()) {
      const visible = matchingValues.has(option.value);
      option.hidden = !visible;
      option.disabled = !visible;
    }

    if (!matchingValues.has(elements.planId.value)) {
      elements.planId.value = matching[0]?.value || '';
    }
    if (placeholder) {
      placeholder.textContent = matching.length > 0
        ? 'Select a plan'
        : 'No plan available';
    }

    if (elements.planAvailability) {
      elements.planAvailability.textContent = matching.length > 0
        ? `${matching.length} ${matching.length === 1 ? 'plan' : 'plans'} available for ${elements.currency.value}`
        : 'No plan available';
      elements.planAvailability.dataset.state = matching.length > 0
        ? 'available'
        : 'unavailable';
    }

    elements.planId.disabled =
      catalogUnavailable ||
      paymentRunning ||
      !isSubscriptionModel() ||
      matching.length === 0;
  }

  function syncSubscriptionPlanPrice() {
    if (!isSubscriptionModel()) return;

    const option = selectedPlanOption();
    const price = typeof option?.dataset?.price === 'string'
      ? option.dataset.price.trim()
      : '';
    elements.amount.readOnly = true;
    if (price) {
      elements.amount.value = price;
      elements.amount.removeAttribute('min');
      elements.amount.removeAttribute('max');
      if (elements.demoRate) {
        elements.demoRate.textContent =
          `${elements.currency.value} price set by the Braintree plan`;
      }
    }
  }

  function updateRecurringConfiguration({ announce = false } = {}) {
    const recurring = isRecurringIntent();
    const subscription = isSubscriptionModel();

    if (recurring) {
      transactionMode = 'submit_for_settlement';
      elements.expectedOutcome.value = 'approved';
      elements.amount.readOnly = false;
      elements.expectedOutcome.disabled = true;
    } else {
      elements.expectedOutcome.disabled = catalogUnavailable || paymentRunning;
    }

    if (elements.recurringOptions) elements.recurringOptions.hidden = !recurring;
    if (elements.recurringNotice) elements.recurringNotice.hidden = !recurring;
    if (elements.planField) elements.planField.hidden = !subscription;
    if (elements.merchantManagedCopy) {
      elements.merchantManagedCopy.hidden = subscription;
    }
    if (elements.braintreeSubscriptionCopy) {
      elements.braintreeSubscriptionCopy.hidden = !subscription;
    }

    updatePlanAvailability();
    updateExpectedOutcomeConfiguration({ resetAmount: false });
    syncSubscriptionPlanPrice();
    updateRunButtonLabel();
    refreshPaymentMethodPresentation();

    if (announce && recurring && subscription && !hasPlansForSelectedCurrency()) {
      setCheckoutStatus(
        `No plan for ${elements.currency.value}. You can still run the billing schedule yourself.`,
        'preview'
      );
    }
  }

  function updateCurrencyConfiguration({ resetAmount = false } = {}) {
    const option = selectedCurrencyOption();
    if (!option) {
      elements.currencyPrefix.textContent = elements.currency.value || '—';
      return;
    }

    elements.currencyPrefix.textContent = option.dataset.symbol || option.value;
    if (elements.fxGuidance) {
      elements.fxGuidance.hidden = option.value === elements.fxGuidance.dataset.baseCurrency;
    }
    elements.amount.step = option.dataset.step || '0.01';
    elements.amount.setAttribute(
      'inputmode',
      elements.amount.step === '1' ? 'numeric' : 'decimal'
    );
    updateExpectedOutcomeConfiguration({ resetAmount });
  }

  function updateExpectedOutcomeConfiguration({ resetAmount = true } = {}) {
    const option = selectedCurrencyOption();
    // Saved-method (recurring) charges are approved only; the server refuses other outcomes.
    const expectedOutcome = isRecurringIntent() ? 'approved' : elements.expectedOutcome.value;
    if (isRecurringIntent()) {
      elements.expectedOutcome.value = 'approved';
    }
    const approved = expectedOutcome === 'approved';
    const sandboxAmount = expectedOutcome === 'processor_declined'
      ? option?.dataset.processorDeclinedAmount
      : expectedOutcome === 'gateway_rejected'
        ? option?.dataset.gatewayRejectedAmount
        : null;

    elements.amount.readOnly = !approved;
    if (approved) {
      elements.amount.min = option?.dataset.minimum || '0.01';
      elements.amount.max = option?.dataset.maximum || '1999.99';
      if (resetAmount && option?.dataset.demoAmount) {
        elements.amount.value = option.dataset.demoAmount;
      }
      if (elements.demoRate) {
        elements.demoRate.textContent = option?.dataset.demoRate || 'Demo rate unavailable';
      }
    } else {
      elements.amount.min = sandboxAmount || '0';
      elements.amount.max = sandboxAmount || '0';
      if (sandboxAmount) elements.amount.value = sandboxAmount;
      if (elements.demoRate) {
        elements.demoRate.textContent = `${outcomeLabelFor(expectedOutcome)}; fixed Sandbox test amount, not a converted price`;
      }
    }

    updateRunButtonLabel();
    // The amount can change in code (outcome or demo amount), with no input event.
    if (paypalCurrentSetup) renderPayPalMessages();
  }

  function updateRunButtonLabel() {
    if (!elements.runButtonLabel) return;
    const expectedOutcome = elements.expectedOutcome.value;
    const methodLabel = paymentMethodLabels[selectedPaymentMethod()] || 'payment method';
    const authenticatingCard =
      selectedPaymentMethod() === paymentMethodCardId && useThreeDSecureForCard();

    if (isRecurringIntent() && isSubscriptionModel()) {
      elements.runButtonLabel.textContent = authenticatingCard
        ? 'Check card, save it and start subscription'
        : `Save ${methodLabel.toLowerCase()} and start subscription`;
    } else if (isRecurringIntent()) {
      elements.runButtonLabel.textContent = authenticatingCard
        ? 'Check card, save it and take first payment'
        : `Save ${methodLabel.toLowerCase()} and take first payment`;
    } else if (expectedOutcome === 'processor_declined') {
      elements.runButtonLabel.textContent = isPayPalSelected()
        ? 'Run the PayPal decline test'
        : 'Run the bank decline test';
    } else if (expectedOutcome === 'gateway_rejected') {
      elements.runButtonLabel.textContent = 'Run the Braintree rejection test';
    } else if (transactionMode === 'authorize_only') {
      elements.runButtonLabel.textContent = authenticatingCard
        ? 'Check card and authorise'
        : 'Authorise payment (capture later)';
    } else {
      elements.runButtonLabel.textContent = authenticatingCard
        ? 'Check card and pay'
        : 'Run the test payment';
    }
  }

  function isCatalogUnavailable(payload) {
    return payload?.error?.code === 'CATALOG_UNAVAILABLE';
  }

  function renderCatalogUnavailable(payload) {
    const message =
      payload?.error?.message ||
      "Braintree isn't reachable. Try again before paying.";

    previewGeneration += 1;
    catalogUnavailable = true;
    setFreshPreviewRequired(false);
    if (document.body?.dataset) {
      document.body.dataset.catalogAvailable = 'false';
    }
    for (const staleElement of elements.staleCatalogContent) {
      staleElement.hidden = true;
    }
    paymentMethodRouteReady = false;
    threeDSecurePolicy = null;
    availablePaymentMethods = new Set(['card']);
    setPaymentSetupAvailability(false);
    setIntentControlsDisabled(true);
    elements.intentSummary.textContent = '—';
    elements.accountSummary.textContent = 'No accounts loaded';
    elements.routeReason.textContent = message;
    resetTransactionProof();
    elements.noRouteNotice.hidden = true;
    if (elements.recurringNotice) elements.recurringNotice.hidden = true;
    if (elements.recurringOptions) elements.recurringOptions.hidden = true;
    setInspectorState('Unavailable', 'blocked');
    setCheckoutStatus(message, 'blocked');
  }

  function setRefreshStatus(message) {
    for (const [index, status] of elements.refreshStatuses.entries()) {
      if (index === 0) {
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
      } else {
        status.removeAttribute('role');
        status.removeAttribute('aria-live');
      }
      status.textContent = message;
    }
  }

  async function refreshCatalog() {
    for (const button of elements.refreshButtons) {
      button.disabled = true;
    }
    setRefreshStatus('Reloading merchant accounts from Braintree…');

    try {
      const response = await postJson('/api/demo/catalog/refresh', {});
      const refreshed =
        response.ok &&
        response.data?.success !== false &&
        response.data?.status !== 'failed' &&
        response.data?.catalog?.status !== 'failed';

      if (!refreshed) {
        const message =
          response.data?.error?.message ||
          'Braintree did not return the merchant accounts. Check the Sandbox connection and try again.';
        renderCatalogUnavailable({
          ...response.data,
          error: {
            ...response.data?.error,
            code: 'CATALOG_UNAVAILABLE',
            message,
          },
        });
        await schedulePaymentMethodTeardown();
        setRefreshStatus(message);
        return;
      }

      setRefreshStatus('Accounts reloaded. Refreshing the page…');
      window.location.reload();
    } catch {
      const message = 'The reload could not finish. Try again.';
      renderCatalogUnavailable({
        error: { code: 'CATALOG_UNAVAILABLE', message },
      });
      await schedulePaymentMethodTeardown();
      setRefreshStatus(message);
    } finally {
      for (const button of elements.refreshButtons) {
        button.disabled = false;
      }
    }
  }

  async function teardownHostedFields() {
    const instance = hostedFieldsInstance;
    hostedFieldsInstance = null;

    if (instance && typeof instance.teardown === 'function') {
      try {
        await instance.teardown();
      } catch {
        // The containers are rebuilt by the next Hosted Fields initialization.
      }
    }
  }

  async function teardownThreeDSecure() {
    const instance = threeDSecureInstance;
    threeDSecureInstance = null;

    if (instance && typeof instance.teardown === 'function') {
      try {
        await instance.teardown();
      } catch {
        // A fresh route preview creates a new 3D Secure component.
      }
    }
  }

  async function teardownPayPal() {
    const entries = paypalButtonInstances;
    const instance = paypalCheckoutInstance;
    paypalButtonInstances = [];
    paypalMessagesToken += 1;
    paypalCurrentSetup = null;
    paypalCheckoutInstance = null;
    paypalSdkConfigurationKey = null;

    await closePayPalEntries(entries);
    if (elements.paypalButton) elements.paypalButton.replaceChildren();
    if (elements.paypalPaylaterButton) {
      elements.paypalPaylaterButton.replaceChildren();
      elements.paypalPaylaterButton.hidden = true;
    }
    if (elements.paypalMessages) {
      elements.paypalMessages.replaceChildren();
      elements.paypalMessages.hidden = true;
    }

    if (instance && typeof instance.teardown === 'function') {
      try {
        await instance.teardown();
      } catch {
        // A fresh route preview creates a new Braintree PayPal component.
      }
    }
  }

  async function teardownPaymentMethods() {
    setPaymentSetupAvailability(false);
    routedMerchantAccountId = null;
    await teardownDataCollector();
    await teardownHostedFields();
    await teardownThreeDSecure();
    await teardownPayPal();
  }

  function schedulePaymentMethodPreparation(routePayload, generation) {
    paymentSetupLifecycle = paymentSetupLifecycle
      .catch(() => undefined)
      .then(() => preparePaymentMethod(routePayload, generation));
    return paymentSetupLifecycle;
  }

  function schedulePaymentMethodTeardown() {
    paymentSetupLifecycle = paymentSetupLifecycle
      .catch(() => undefined)
      .then(() => teardownPaymentMethods());
    return paymentSetupLifecycle;
  }

  // "How this payment ran" is shown only for the run on screen.
  function resetNarration() {
    if (elements.narrationSteps) elements.narrationSteps.replaceChildren();
    if (elements.narrationPanel) elements.narrationPanel.hidden = true;
  }

  const NARRATION_KINDS = Object.freeze(['done', 'success', 'error', 'info']);

  function buildNarrationStep(step, number) {
    const item = document.createElement('li');
    const kind = NARRATION_KINDS.includes(step.kind) ? step.kind : 'info';
    item.className = `narration-step is-${kind}`;

    const marker = document.createElement('span');
    marker.className = 'narration-marker';
    marker.setAttribute('aria-hidden', 'true');
    marker.textContent = String(number);

    const copy = document.createElement('div');
    copy.className = 'narration-copy';
    const business = document.createElement('strong');
    business.textContent = step.business;
    copy.append(business);

    item.append(marker, copy);
    return item;
  }

  // Renders the server's narration payload as given. The server decides the
  // wording; this only shows the steps, in order, and hides when there are none.
  function renderNarration(narration) {
    if (!elements.narrationPanel || !elements.narrationSteps) return;
    const steps = Array.isArray(narration?.steps)
      ? narration.steps.filter((step) => step && typeof step.business === 'string' && step.business !== '')
      : [];
    elements.narrationSteps.replaceChildren(
      ...steps.map((step, index) => buildNarrationStep(step, index + 1))
    );
    elements.narrationPanel.hidden = steps.length === 0;
  }

  function resetTransactionProof() {
    resetNarration();
    elements.verificationCard.hidden = true;
    elements.verificationCard.classList.remove('is-failed', 'is-neutral', 'status--passed', 'status--failed');
    if (elements.proofPlaceholder) elements.proofPlaceholder.hidden = false;
    elements.controlPanelLink.hidden = true;
    elements.controlPanelLink.removeAttribute('href');
    resetExpectedReturned();
    resetNextStep();
    resetRecurringProof();
  }

  function resetExpectedReturned() {
    if (elements.expectedReturned) elements.expectedReturned.hidden = true;
    if (elements.expectedReturnedRows) elements.expectedReturnedRows.replaceChildren();
    if (elements.expectedReturnedSummary) {
      elements.expectedReturnedSummary.textContent = '';
      elements.expectedReturnedSummary.removeAttribute('role');
    }
  }

  function resetNextStep() {
    if (elements.nextStepCopy) elements.nextStepCopy.textContent = '';
    if (elements.nextStepSecondaryLink) elements.nextStepSecondaryLink.hidden = true;
    syncNextStepVisibility();
  }

  // The Control Panel link sits inside the next-step box, so the box stays open
  // for that link even when there is no next-step copy.
  function syncNextStepVisibility() {
    if (!elements.nextStep) return;
    const hasCopy = Boolean(elements.nextStepCopy?.textContent);
    const hasControlPanelLink = Boolean(
      elements.controlPanelLink && !elements.controlPanelLink.hidden
    );
    elements.nextStep.hidden = !hasCopy && !hasControlPanelLink;
  }

  // A result arrives below the form: when the proof panel's top has scrolled
  // above the viewport, bring it back to the top (instant for reduced motion).
  function revealInspectorIfAbove() {
    const panel = document.querySelector('.inspector-panel');
    if (!panel || typeof panel.getBoundingClientRect !== 'function') return;
    if (panel.getBoundingClientRect().top >= 0) return;
    if (typeof panel.scrollIntoView !== 'function') return;
    const reduceMotion = typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    panel.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  // The runner's home one-time preset: where a failed result sends the presenter.
  function homeRunHref() {
    return form?.dataset?.homeHref || '/demo/payments';
  }

  // A decline, rejection or dispute preset is triggered by the card, so a PayPal choice switches to card.
  function presetUsesCardTrigger(preset) {
    return (preset.dataset.expectedOutcome || 'approved') !== 'approved' ||
      preset.dataset.disputeScenario === 'true';
  }

  function presetIdsWhere(predicate) {
    return new Set(
      elements.presets
        .filter(predicate)
        .map((preset) => preset.dataset.scenarioId)
    );
  }

  function disputePresetIds() {
    return presetIdsWhere((preset) => preset.dataset.disputeScenario === 'true');
  }

  // The Activity row for a result, when the server recorded one.
  function activityHrefFor(payload) {
    const eventId = typeof payload?.auditEventId === 'string' ? payload.auditEventId.trim() : '';
    return eventId !== '' ? `/demo/log#event-${encodeURIComponent(eventId)}` : null;
  }

  // Next-step links: one primary action and at most one secondary link.
  function showNextStep({ copy, primary, secondary = null }) {
    if (!elements.nextStep || !elements.nextStepLink) return;
    elements.nextStepCopy.textContent = copy;
    elements.nextStepLink.textContent = primary.label;
    elements.nextStepLink.href = primary.href;
    if (elements.nextStepSecondaryLink) {
      elements.nextStepSecondaryLink.hidden = !secondary;
      if (secondary) {
        elements.nextStepSecondaryLink.textContent = secondary.label;
        elements.nextStepSecondaryLink.href = secondary.href;
      }
    }
    elements.nextStep.hidden = false;
  }

  // The bank check shown for the charge on screen. A charge taken from a saved
  // card has no bank check of its own; its check happened when the card was saved.
  function ownBankCheckLabel(verification) {
    if (verification?.evidenceScope === 'vault_setup') return 'Checked when saved';
    if (verification?.transactionAuthenticated === false) return 'Not run on this charge';
    return MerchantLabels.threeDSecureStatusLabel(verification?.status) ||
      (verification?.performed ? 'Bank check run' : 'Bank check not run');
  }

  function resetRecurringProof() {
    currentRecurringEventId = null;
    recurringStartCompleted = false;
    recurringAccount = null;
    completedPaymentMethod = null;
    if (elements.recurringActions) elements.recurringActions.hidden = true;
    if (elements.recurringActionStatus) elements.recurringActionStatus.textContent = '';
    if (elements.recurringProof) elements.recurringProof.hidden = true;
    if (elements.recurringModelProof) elements.recurringModelProof.textContent = '—';
    if (elements.transactionSourceProof) {
      elements.transactionSourceProof.textContent = '—';
    }
    setRecurringActionButtonsDisabled(false);
  }

  function recurringActionButtons() {
    return [
      elements.nextCycleButton,
      elements.vaultOneTimeButton,
      elements.refreshSubscriptionButton,
      elements.cancelSubscriptionButton,
    ].filter(Boolean);
  }

  function setRecurringActionButtonsDisabled(disabled) {
    for (const button of recurringActionButtons()) {
      button.disabled = disabled;
    }
  }

  function renderResolvingState() {
    const intent = currentIntent();
    threeDSecurePolicy = null;
    paymentMethodRouteReady = false;
    updateThreeDSecurePresentation();
    const mode = transactionModeLabels[intent.transactionMode] || intent.transactionMode;
    const method = paymentMethodLabels[intent.paymentMethod] || intent.paymentMethod;
    elements.intentSummary.textContent = `${intent.currency}, ${paymentTypeLabels[intent.paymentType] || intent.paymentType}, ${method}, ${mode}`;
    elements.accountSummary.textContent = 'Working out the account…';
    elements.routeReason.textContent = 'Checking every merchant account to find the one for this payment.';
    if (elements.recurringNotice) elements.recurringNotice.hidden = true;
    elements.noRouteNotice.hidden = true;
  }

  // The routing reason as one sentence a presenter can read aloud.
  function routeHeadline(route) {
    const currency = route.intent?.currency || '';
    const type = route.intent?.paymentType === 'recurring' ? 'recurring' : 'one-time';
    if (!route.matched) {
      return `No merchant account takes ${currency} ${type} payments, so nothing is sent to Braintree.`;
    }
    return `${currency} ${type} payments go to this account.`;
  }

  // The server's plain reason for a matched route ("<Account> takes CAD one-time
  // payments. Your routing rules set this."). The account name already sits on
  // the line above, so it is dropped here. Falls back to the headline.
  function matchedRouteReason(route) {
    const reason = typeof route.reason === 'string' ? route.reason.trim() : '';
    if (reason === '') return routeHeadline(route);
    return reason.replace(/^.+? takes (?=[A-Z]{3} )/, 'This account takes ');
  }

  function renderDecision(payload) {
    const route = payload.route;
    const request = payload.request || {};
    const paymentType = paymentTypeLabels[route.intent.paymentType] || route.intent.paymentType;
    const modeLabel =
      transactionModeLabels[request.transactionMode] || request.transactionMode;
    const method =
      paymentMethodLabels[request.paymentMethod] || request.paymentMethod;

    elements.intentSummary.textContent = [
      route.intent.currency || '—',
      paymentType || '—',
      method,
      modeLabel,
    ].filter(Boolean).join(', ');
    elements.accountSummary.textContent = route.matched
      ? route.account.label
      : 'No merchant account';
    elements.routeReason.textContent = route.matched
      ? matchedRouteReason(route)
      : routeHeadline(route);
    threeDSecurePolicy = route.matched
      ? normalizeThreeDSecurePolicy(route.account?.threeDSecurePolicy)
      : null;
    updateRunButtonLabel();

    const recurring = route.intent.paymentType === 'recurring';
    if (elements.recurringNotice) elements.recurringNotice.hidden = !recurring;
    elements.noRouteNotice.hidden = route.matched;

    if (!route.matched) {
      paymentMethodRouteReady = false;
      availablePaymentMethods = new Set(['card']);
      refreshPaymentMethodPresentation();
      setInspectorState('Stopped: no account', 'blocked');
      setThreeDSecureStatus('No bank check, because no account takes this payment.', 'unavailable');
      setCheckoutStatus('Nothing will be sent to Braintree, because no merchant account takes this payment.', 'blocked');
    } else {
      const configuredMethods = Array.isArray(route.account?.paymentMethods)
        ? route.account.paymentMethods.filter((paymentMethod) =>
            [paymentMethodCardId, paymentMethodPayPalId].includes(paymentMethod)
          )
        : ['card'];
      availablePaymentMethods = new Set(
        configuredMethods.includes('card') ? configuredMethods : ['card']
      );
      if (!availablePaymentMethods.has(selectedPaymentMethod())) {
        elements.paymentMethodCard.checked = true;
        if (elements.paymentMethodPayPal) elements.paymentMethodPayPal.checked = false;
      }
      paymentMethodRouteReady = true;
      refreshPaymentMethodPresentation();
      setInspectorState('Ready to pay', 'ready');
      setCheckoutStatus(
        isPayPalSelected()
          ? recurring
            ? 'Account chosen. Loading PayPal to save the approval…'
            : 'Account chosen. Loading PayPal…'
          : recurring
            ? 'Account chosen. Loading secure card fields to save the card…'
            : 'Account chosen. Loading secure card fields…'
      );
    }

  }

  // Business-readable name for each returned value.
  function returnedAccountLabel(merchantAccountId) {
    if (!merchantAccountId) return null;
    const labels = accountLabels();
    return Object.hasOwn(labels, merchantAccountId) ? labels[merchantAccountId] : null;
  }

  // The account labels the server rendered on the form, keyed by merchant account ID.
  function accountLabels() {
    try {
      const parsed = JSON.parse(form.dataset.accountLabels || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function buildExpectedReturnedRows(payload) {
    const route = payload.route || {};
    const request = payload.request || {};
    const verification = payload.verification || null;
    const currencyCheck = payload.currencyVerification || null;
    const methodCheck = payload.paymentMethodVerification || null;
    const threeDSecure = payload.threeDSecureVerification || null;
    const rows = [];

    if (verification) {
      const actualId = verification.actualMerchantAccountId || null;
      const expectedLabel = route.account?.label || 'Planned account';
      const returnedLabel = actualId
        ? returnedAccountLabel(actualId) || 'An account not in your list'
        : null;
      rows.push({
        check: 'Merchant account',
        expected: expectedLabel,
        returned: returnedLabel || 'Not returned yet',
        state: verification.passed === true
          ? 'match'
          : actualId
            ? 'mismatch'
            : 'pending',
      });
    }

    if (currencyCheck) {
      rows.push({
        check: 'Currency',
        expected: currencyCheck.expectedCurrency || route.intent?.currency || '—',
        returned: currencyCheck.actualCurrency || 'Not returned yet',
        state: currencyCheck.passed === true
          ? 'match'
          : currencyCheck.actualCurrency ? 'mismatch' : 'pending',
      });
    }

    if (methodCheck) {
      const expectedMethod = paymentMethodLabels[request.paymentMethod] || request.paymentMethod || '—';
      const returnedMethod = methodCheck.actualPaymentMethod
        ? paymentMethodLabels[methodCheck.actualPaymentMethod] || methodCheck.actualPaymentMethod
        : null;
      rows.push({
        check: 'Payment method',
        expected: expectedMethod,
        returned: returnedMethod || 'Not returned yet',
        state: methodCheck.passed === true
          ? 'match'
          : returnedMethod ? 'mismatch' : 'pending',
      });
    }

    if (threeDSecure && threeDSecure.applicable !== false) {
      const required = threeDSecure.required === true;
      const notPaid = payload.paymentApproved === false;
      if (required) {
        rows.push({
          check: 'Bank check (3D Secure)',
          expected: 'Required: must pass',
          returned: ownBankCheckLabel(threeDSecure),
          state: threeDSecure.passed === true ? 'match' : 'mismatch',
        });
        const liability = MerchantLabels.liabilityState({
          paymentApproved: payload.paymentApproved,
          liabilityShifted: threeDSecure.liabilityShifted,
        });
        rows.push({
          check: 'Fraud chargeback liability moves to the bank',
          expected: 'Yes',
          returned: MerchantLabels.LIABILITY_SHORT_LABELS[liability],
          state: liability === 'moved'
            ? 'match'
            : notPaid ? 'neutral' : 'mismatch',
        });
      } else {
        rows.push({
          check: 'Bank check (3D Secure)',
          expected: 'Optional',
          returned: ownBankCheckLabel(threeDSecure),
          state: 'neutral',
        });
      }
    }

    return rows;
  }

  function renderExpectedReturned(payload) {
    if (!elements.expectedReturned || !elements.expectedReturnedRows) return;
    const rows = payload?.route ? buildExpectedReturnedRows(payload) : [];
    if (rows.length === 0) {
      resetExpectedReturned();
      return;
    }

    const mismatches = rows.filter((row) => row.state === 'mismatch');
    const pending = rows.filter((row) => row.state === 'pending');
    const tableRows = rows.map((row) => {
      const tr = document.createElement('tr');
      tr.dataset.state = row.state;

      const check = document.createElement('th');
      check.setAttribute('scope', 'row');
      check.textContent = row.check;

      const expected = document.createElement('td');
      const expectedLabel = document.createElement('strong');
      expectedLabel.textContent = row.expected;
      expected.append(expectedLabel);

      const returned = document.createElement('td');
      const returnedLabel = document.createElement('strong');
      returnedLabel.textContent = row.returned;
      returned.append(returnedLabel);

      const result = document.createElement('td');
      const badge = document.createElement('span');
      const statusByState = {
        match: { cls: 'status--passed', icon: '✓', text: 'Match' },
        mismatch: { cls: 'status--failed', icon: '✕', text: 'Mismatch' },
        pending: { cls: '', icon: '…', text: 'Pending' },
        neutral: { cls: '', icon: '–', text: 'Not counted' },
      }[row.state] || { cls: '', icon: '…', text: 'Pending' };
      badge.className = `status expected-result is-${row.state} ${statusByState.cls}`.trim();
      const icon = document.createElement('span');
      icon.className = 'status-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = statusByState.icon;
      badge.append(icon, statusByState.text);
      result.append(badge);

      tr.append(check, expected, returned, result);
      return tr;
    });
    elements.expectedReturnedRows.replaceChildren(...tableRows);

    const summary = elements.expectedReturnedSummary;
    // A different result counts as a mismatch even when every value matched.
    const resultMismatch = payload.demoOutcome?.matched === false;
    const differences = [
      ...mismatches.map((row) => row.check.toLowerCase()),
      ...(resultMismatch ? ['result'] : []),
    ];
    if (differences.length > 0) {
      summary.textContent = `Mismatch: Braintree returned a different ${differences.join(', ')} than planned. Do not retry. Open this payment in Activity to review it.`;
      summary.setAttribute('role', 'alert');
      summary.dataset.state = 'mismatch';
    } else if (pending.length > 0) {
      summary.textContent = 'Everything returned so far matches the plan. Some values are checked later.';
      summary.removeAttribute('role');
      summary.dataset.state = 'pending';
    } else {
      summary.textContent = 'All checks match the plan.';
      summary.removeAttribute('role');
      summary.dataset.state = 'match';
    }
    elements.expectedReturned.hidden = false;
    elements.expectedReturned.dataset.state = differences.length > 0 ? 'mismatch' : 'match';
    if (elements.proofPlaceholder) elements.proofPlaceholder.hidden = true;
  }

  function renderVerification(payload) {
    if (!payload?.verification) return;

    const checks = [
      payload.verification,
      payload.currencyVerification,
      payload.paymentMethodVerification,
      payload.threeDSecureVerification,
    ].filter(Boolean);
    // A different result from the one this test expects is never a pass (R1).
    const resultMismatch = payload.demoOutcome?.matched === false ||
      payload.error?.code === 'UNEXPECTED_DEMO_OUTCOME';
    const passed = !resultMismatch && checks.every((check) => check.passed === true);
    // Only an approval earns "Approved" or "Confirmed". A matched decline or rejection is
    // neutral: it matched the plan, but nothing was approved, so it never gets a green tick.
    const notApproved = payload.paymentApproved === false;
    const threeDSecure = payload.threeDSecureVerification;
    const vaultSetupEvidence = threeDSecure?.evidenceScope === 'vault_setup';
    const vaultSetupVerified = Boolean(
      passed && vaultSetupEvidence && threeDSecure?.performed === true
    );
    const matchedNotApproved = Boolean(passed && notApproved && !vaultSetupVerified);
    elements.verificationCard.hidden = false;
    elements.verificationCard.classList.toggle('is-failed', !passed);
    elements.verificationCard.classList.toggle('is-neutral', matchedNotApproved);
    elements.verificationCard.classList.toggle('status--passed', passed && !matchedNotApproved);
    elements.verificationCard.classList.toggle('status--failed', !passed);
    if (elements.proofPlaceholder) elements.proofPlaceholder.hidden = true;
    elements.verificationIcon.textContent = !passed ? '✕' : matchedNotApproved ? '•' : '✓';
    const declinedVerb = payload.demoOutcome?.actual === 'gateway_rejected' ? 'rejected' : 'declined';
    elements.verificationTitle.textContent = resultMismatch
      ? 'Different from the plan'
      : !passed
        ? "Mismatch: Braintree's answer differs from the plan"
        : vaultSetupVerified
            ? 'Confirmed: the card was saved as planned'
            : matchedNotApproved
              ? `Matched the plan: Braintree ${declinedVerb} this as planned.`
              : 'Confirmed: Braintree processed this as planned';
    const verifiedMethod = payload.paymentMethodVerification?.actualPaymentMethod || payload.request?.paymentMethod;
    const verifiedMethodLabel = paymentMethodLabels[verifiedMethod] || 'payment';
    const transactionAuthenticationDisclaimed =
      vaultSetupEvidence || threeDSecure?.transactionAuthenticated === false;
    elements.verificationCopy.textContent = resultMismatch
      ? mismatchCopy(payload)
      : passed
          ? vaultSetupVerified
            ? `Braintree returned the planned account, ${verifiedMethodLabel} and currency. The bank check covers saving the card as a recurring mandate, not this transaction.`
            : transactionAuthenticationDisclaimed
              ? 'Braintree returned the planned account, payment method and currency. No transaction-level 3D Secure authentication was recorded.'
              : `Braintree returned the ${verifiedMethodLabel} payment on the planned merchant account and currency. The table below shows each check.`
          : 'Do not retry. The table below shows which values differ. Check the payment in Activity, then check the Braintree Sandbox Control Panel before you try again.';
  }

  // The copy for a result that differs from the plan. Nothing here retries.
  function mismatchCopy(payload) {
    if (payload.paymentApproved === true) {
      return 'Braintree approved this payment, but this test expected it to fail. Do not retry. Check it in Activity first.';
    }
    const resultMethod = payload.request?.paymentMethod || selectedPaymentMethod();
    const actual = outcomeLabelFor(payload.demoOutcome?.actual, resultMethod);
    const expected = outcomeLabelFor(payload.demoOutcome?.expected, resultMethod);
    if (actual && expected) {
      return `Braintree returned "${actual}", not "${expected}". Do not retry. Check it in Activity first.`;
    }
    return 'Braintree returned a different result from the one this test expects. Do not retry. Check it in Activity first.';
  }

  function renderControlPanelLink(payload) {
    if (
      typeof payload?.controlPanelUrl === 'string' &&
      payload.controlPanelUrl.startsWith('https://sandbox.braintreegateway.com/')
    ) {
      elements.controlPanelLink.href = payload.controlPanelUrl;
      if (elements.controlPanelLinkLabel) {
        const opensSubscription =
          Boolean(payload?.subscription) ||
          payload?.recurringModel === 'braintree_subscription' ||
          payload.controlPanelUrl.includes('/subscriptions/');
        elements.controlPanelLinkLabel.textContent = opensSubscription
          ? 'Open this subscription in the Braintree Sandbox Control Panel'
          : 'Open this payment in the Braintree Sandbox Control Panel';
      }
      elements.controlPanelLink.hidden = false;
      syncNextStepVisibility();
    }
  }

  // After an approved payment, point to the matching next action. Capture and
  // refund use the log's own actions; a dispute sale points to Disputes.
  function renderNextStep(payload) {
    const activityHref = activityHrefFor(payload) || '/demo/log';
    const status = String(payload?.transactionStatus || '').toLowerCase();

    if (disputePresetIds().has(payload?.request?.scenarioId)) {
      showNextStep({
        copy: 'The sale is recorded. A dispute can take a short time to appear, so check Disputes shortly.',
        primary: { label: 'Open disputes', href: '/demo/disputes' },
      });
      return;
    }
    if (payload?.transactionStatus === 'authorized') {
      showNextStep({
        copy: 'This payment is authorised but not yet captured. The money is held until you capture it.',
        primary: { label: 'Capture this payment in Activity', href: activityHref },
      });
    } else if (status === 'settled') {
      showNextStep({
        copy: 'This payment has settled. You can refund it from Activity.',
        primary: { label: 'Refund this payment in Activity', href: activityHref },
      });
    } else if (settledStatuses.includes(status)) {
      showNextStep({
        copy: 'This payment is waiting to settle. In Activity you can simulate settlement (Sandbox only), then refund it.',
        primary: { label: 'Open this payment in Activity', href: activityHref },
      });
    } else {
      resetNextStep();
    }
  }

  // A failed result (decline or rejection): nothing was approved. The primary
  // link is the approved purchase; the Activity row is the secondary link.
  function renderFailedResultNextStep(payload) {
    const activityHref = activityHrefFor(payload);
    showNextStep({
      copy: 'Nothing was approved, so there is nothing to capture or refund.',
      primary: { label: 'Run the approved purchase', href: homeRunHref() },
      secondary: activityHref
        ? { label: 'Open this payment in Activity', href: activityHref }
        : null,
    });
  }

  // A stopped bank check: retry on this page. The secondary link is the Activity
  // row when the server recorded one; otherwise it is the approved purchase.
  function renderBankCheckStoppedNextStep(payload) {
    const activityHref = activityHrefFor(payload);
    showNextStep({
      copy: 'The bank check stopped the payment, so nothing was approved. You can try the bank check again on this page.',
      primary: { label: 'Try the bank check again', href: '#three-d-secure-scenarios' },
      secondary: activityHref
        ? { label: 'Open this payment in Activity', href: activityHref }
        : { label: 'Run the approved purchase', href: homeRunHref() },
    });
  }

  function bankCheckFinishedPrefix() {
    return bankCheckLiabilityShifted ? 'Bank check passed.' : 'Bank check finished.';
  }

  // Once the server has answered, the bank check line repeats its answer.
  function renderBankCheckAnswer(payload) {
    const verification = payload?.threeDSecureVerification;
    if (!verification || verification.applicable === false || verification.performed !== true) {
      return;
    }
    if (verification.liabilityShifted === true) {
      setThreeDSecureStatus('Bank check passed.', 'authenticated');
      return;
    }
    const readable = MerchantLabels.threeDSecureStatusLabel(verification.status);
    const answer = readable ? `${readable}.` : 'Bank check result not reported.';
    setThreeDSecureStatus(
      `${answer} Liability for fraud chargebacks did not move to the bank.`,
      'failed'
    );
  }

  function renderPaymentResult(payload, httpOk, outcomeUncertain = false) {
    if (payload?.route) {
      renderDecision(payload);
    }
    renderBankCheckAnswer(payload);
    renderVerification(payload);
    renderExpectedReturned(payload);
    renderNarration(payload.narration);

    renderControlPanelLink(payload);
    revealInspectorIfAbove();

    const auditWarning = payload.audit?.persisted === false
      ? payload.audit.warning || 'This payment reached Braintree, but this demo could not save its record.'
      : null;

    if (httpOk && payload.success) {
      const actualOutcome = payload.demoOutcome?.actual;
      const expectedFailureObserved =
        payload.demoOutcome?.matched === true &&
        ['processor_declined', 'gateway_rejected'].includes(actualOutcome);
      const resultMethod = payload.request?.paymentMethod || selectedPaymentMethod();
      const succeededMessage = expectedFailureObserved
        ? `${outcomeLabelFor(actualOutcome, resultMethod)} as planned. No payment was approved, and Braintree's answer matches the plan.`
        : payload.transactionStatus === 'authorized'
          ? 'Authorised, not yet captured. Braintree confirmed the account and currency. Capture it in Activity when you are ready.'
          : `${paymentMethodLabels[payload.request?.paymentMethod] || 'Payment'} confirmed. Braintree processed it on the account we planned.`;

      if (auditWarning) {
        setFreshPreviewRequired(true);
        setInspectorState('Processed, not saved', 'preview');
        setCheckoutStatus(auditWarning, 'warning');
      } else {
        setInspectorState(
          expectedFailureObserved
            ? 'As planned'
            : payload.transactionStatus === 'authorized'
              ? 'Authorised'
              : 'Paid',
          'verified'
        );
        setCheckoutStatus(succeededMessage, 'success');
      }
      if (expectedFailureObserved) {
        renderFailedResultNextStep(payload);
      } else {
        renderNextStep(payload);
      }
      return;
    }

    resetNextStep();
    if (
      payload.error?.code === 'THREE_D_SECURE_REQUIRED' ||
      payload.error?.code === 'THREE_D_SECURE_AUTHENTICATION_FAILED'
    ) {
      setFreshPreviewRequired(false);
      setThreeDSecureStatus('Bank check stopped the payment.', 'failed');
      setInspectorState('Bank check stopped', 'blocked');
      setCheckoutStatus(
        payload.error.message ||
          'The bank check stopped the payment. Nothing was sent, so it is safe to try again.',
        'blocked'
      );
      renderBankCheckStoppedNextStep(payload);
      return;
    }

    if (
      payload.error?.code === 'ROUTE_VERIFICATION_FAILED' ||
      payload.error?.code === 'PAYMENT_METHOD_VERIFICATION_FAILED' ||
      payload.error?.code === 'THREE_D_SECURE_VERIFICATION_FAILED'
    ) {
      setFreshPreviewRequired(true);
      setInspectorState(
        payload.error?.code === 'THREE_D_SECURE_VERIFICATION_FAILED'
          ? 'Mismatch: bank check'
          : 'Mismatch: account',
        'blocked'
      );
      const mismatchMessage =
        payload.error.message ||
        "Braintree returned a payment, but its details didn't match the plan. Do not retry. Review it in Activity, then check the payment again.";
      setCheckoutStatus(
        auditWarning ? `${mismatchMessage} ${auditWarning}` : mismatchMessage,
        'blocked'
      );
      return;
    }

    if (payload.error?.code === 'UNEXPECTED_DEMO_OUTCOME') {
      setFreshPreviewRequired(true);
      setInspectorState('Different from the plan', 'blocked');
      // The server sentence uses the same outcome labels as the rest of the runner.
      setCheckoutStatus(
        payload.error.message ||
          'Braintree returned a different result from the plan. Check the payment again before retrying.',
        payload.paymentApproved ? 'warning' : 'blocked'
      );
      const mismatchActivity = activityHrefFor(payload);
      if (mismatchActivity) {
        showNextStep({
          copy: 'Check this payment in Activity before you try again.',
          primary: { label: 'Open this payment in Activity', href: mismatchActivity },
        });
      }
      return;
    }

    const failureMessage =
      payload.error?.message ||
      payload.braintreeResult?.message ||
      'The payment was not completed.';
    const failedBeforeGateway = payload.error?.code === 'AUDIT_PERSISTENCE_FAILED';
    const gatewayOutcomeRequiresReview =
      outcomeUncertain || payload.error?.code === 'BRAINTREE_REQUEST_FAILED';

    if (auditWarning || gatewayOutcomeRequiresReview) {
      setFreshPreviewRequired(!failedBeforeGateway);
      setInspectorState(
        gatewayOutcomeRequiresReview ? 'Result unknown' : 'Not completed, not saved',
        'blocked'
      );
      const retryWarning = gatewayOutcomeRequiresReview
        ? 'Do not retry until you have checked the Braintree Sandbox Control Panel, then check the payment again.'
        : '';
      setCheckoutStatus(
        [failureMessage, auditWarning, retryWarning].filter(Boolean).join(' '),
        'warning'
      );
    } else {
      setInspectorState('Not completed', 'blocked');
      setCheckoutStatus(failureMessage, 'blocked');
    }
  }

  // The saved-method label names the method the customer actually used.
  function vaultChargeLabel(paymentMethod) {
    return paymentMethod === paymentMethodPayPalId
      ? 'One-off charge using the saved PayPal account'
      : 'One-off charge using the saved card';
  }

  function renderRecurringProof(payload, fallbackModel) {
    if (!elements.recurringProof) return;

    const model = payload?.recurringModel || fallbackModel ||
      elements.recurringModel?.value || 'merchant_managed';
    const source = payload?.transactionSource || payload?.vaultUsage || null;
    elements.recurringProof.hidden = false;
    elements.recurringModelProof.textContent =
      recurringModelLabels[model] || model;
    const sourceLabel = source === 'one_time_from_vault'
      ? vaultChargeLabel(payload?.request?.paymentMethod || recurringVaultMethod)
      : transactionSourceLabels[source];
    elements.transactionSourceProof.textContent = sourceLabel ||
      (model === 'braintree_subscription'
        ? 'Not applicable: Braintree runs the schedule'
        : 'Not applicable');
  }

  function configureRecurringActions(model, payload) {
    const subscription = model === 'braintree_subscription';
    const subscriptionStatus = String(payload?.subscription?.status || '').toLowerCase();
    const paymentMethod =
      payload?.request?.paymentMethod || completedPaymentMethod || 'card';

    elements.recurringActions.hidden = false;
    elements.nextCycleButton.hidden = subscription;
    recurringVaultMethod = paymentMethod;
    elements.vaultOneTimeButton.hidden = false;
    elements.vaultOneTimeButton.textContent = paymentMethod === paymentMethodPayPalId
      ? 'Charge a one-time payment with this PayPal account'
      : 'Charge a one-time payment with this card';
    elements.refreshSubscriptionButton.hidden = !subscription;
    elements.cancelSubscriptionButton.hidden =
      !subscription || ['canceled', 'cancelled', 'expired'].includes(subscriptionStatus);
    setRecurringActionButtonsDisabled(false);
  }

  function renderRecurringResult(payload, httpOk, outcomeUncertain = false) {
    if (payload?.route) renderDecision(payload);

    renderVerification(payload);
    renderExpectedReturned(payload);
    renderNarration(payload.narration);
    renderControlPanelLink(payload);
    revealInspectorIfAbove();

    const model = payload?.recurringModel ||
      elements.recurringModel?.value || 'merchant_managed';
    renderRecurringProof(payload, model);

    const auditWarning = payload?.audit?.persisted === false
      ? payload.audit.warning || 'This payment reached Braintree, but this demo could not save its record.'
      : null;

    if (httpOk && payload?.success === true) {
      const eventId = typeof payload.auditEventId === 'string'
        ? payload.auditEventId.trim()
        : '';
      if (eventId !== '' && !auditWarning) {
        currentRecurringEventId = eventId;
        recurringStartCompleted = true;
        recurringAccount = payload?.route?.matched
          ? {
            merchantAccountId: payload.route.account?.merchantAccountId || null,
            label: payload.route.account?.label || 'the recurring account',
          }
          : null;
        completedPaymentMethod =
          payload?.request?.paymentMethod || selectedPaymentMethod();
        setPaymentSetupAvailability(false);
        configureRecurringActions(model, payload);
        const methodLabel =
          paymentMethodLabels[completedPaymentMethod] || 'Payment method';
        elements.recurringActionStatus.textContent = model === 'braintree_subscription'
          ? 'Subscription started. You can check its status or cancel it from here.'
          : completedPaymentMethod === paymentMethodPayPalId
            ? 'First payment taken. The PayPal account is saved for the next billing cycle.'
            : 'First payment taken. The same saved card can pay the next cycle or a one-off charge.';
        setInspectorState(
          model === 'braintree_subscription' ? 'Subscription started' : 'First payment confirmed',
          'verified'
        );
        setCheckoutStatus(
          model === 'braintree_subscription'
            ? `${methodLabel} saved and the Braintree subscription started on the account we planned.`
            : `${methodLabel} saved and the first payment taken on the account we planned.`,
          'success'
        );
      } else {
        setFreshPreviewRequired(true);
        elements.recurringActions.hidden = true;
        setInspectorState('Processed, not saved', 'preview');
        setCheckoutStatus(
          auditWarning ||
            'Braintree completed the request, but this demo could not save a record of it. Do not retry; check the Control Panel first.',
          'warning'
        );
      }
      return;
    }

    const message = payload?.error?.message ||
      payload?.braintreeResult?.message ||
      'The recurring payment was not completed.';
    if (
      payload?.error?.code === 'THREE_D_SECURE_REQUIRED' ||
      payload?.error?.code === 'THREE_D_SECURE_AUTHENTICATION_FAILED'
    ) {
      setFreshPreviewRequired(false);
      setThreeDSecureStatus('Bank check stopped the card being saved.', 'failed');
      setInspectorState('Bank check stopped', 'blocked');
      setCheckoutStatus(message, 'blocked');
      return;
    }
    const retryUnsafe =
      outcomeUncertain ||
      payload?.retrySafe === false ||
      payload?.error?.code === 'ROUTE_VERIFICATION_FAILED' ||
      payload?.error?.code === 'BRAINTREE_REQUEST_FAILED';
    if (retryUnsafe) {
      setFreshPreviewRequired(true);
      setInspectorState('Result unknown', 'blocked');
      setCheckoutStatus(
        `${message} Do not retry until you have checked the Braintree Sandbox Control Panel, then check the payment again.`,
        'warning',
      );
    } else {
      setInspectorState('Not completed', 'blocked');
      setCheckoutStatus(message, 'blocked');
    }
  }

  // Collects device data from a fresh client for the one-time action. Only a
  // saved PayPal account needs it; without it the server keeps its refusal.
  async function collectVaultDeviceData() {
    if (!window.braintree?.client || !window.braintree?.dataCollector) return null;
    const tokenResponse = await postJson('/api/demo/client-token', {
      ...currentIntent(),
      paymentType: 'one_time',
      paymentMethod: paymentMethodPayPalId,
    });
    if (!tokenResponse.ok || !tokenResponse.data?.clientToken) return null;

    let collector = null;
    try {
      const client = await window.braintree.client.create({
        authorization: tokenResponse.data.clientToken,
      });
      collector = await createDataCollector(client);
      const value = collector?.deviceData;
      return typeof value === 'string' && value.trim() !== '' ? value : null;
    } catch {
      return null;
    } finally {
      try {
        await collector?.teardown?.();
      } catch {
        // The collector is discarded either way.
      }
    }
  }

  async function vaultOneTimeRequest() {
    const json = { 'Content-Type': 'application/json' };
    if (recurringVaultMethod !== paymentMethodPayPalId) {
      return { method: 'POST' };
    }
    const deviceData = await collectVaultDeviceData();
    return deviceData
      ? { method: 'POST', headers: json, body: JSON.stringify({ deviceData }) }
      : { method: 'POST' };
  }

  async function performRecurringAction(action) {
    if (!currentRecurringEventId || recurringActionRunning) return;
    if (elements.recurringNextLink) elements.recurringNextLink.hidden = true;

    if (
      action === 'subscription_cancel' &&
      typeof window.confirm === 'function' &&
      !window.confirm(
        'Cancel this Braintree Sandbox subscription? Future billing cycles will stop.'
      )
    ) {
      elements.recurringActionStatus.textContent =
        'Cancellation dismissed. The subscription was not changed.';
      return;
    }

    const encodedEventId = encodeURIComponent(currentRecurringEventId);
    const paths = {
      next_cycle: `/api/demo/recurring/events/${encodedEventId}/next-cycle`,
      one_time: `/api/demo/recurring/events/${encodedEventId}/one-time`,
      subscription_status: `/api/demo/recurring/subscriptions/${encodedEventId}`,
      subscription_cancel: `/api/demo/recurring/subscriptions/${encodedEventId}/cancel`,
    };
    const path = paths[action];
    if (!path) return;

    const mutatesGateway = action !== 'subscription_status';
    recurringActionRunning = true;
    setRecurringActionButtonsDisabled(true);
    elements.recurringActionStatus.textContent = action === 'subscription_status'
      ? 'Checking the subscription with Braintree…'
      : 'Sending this to Braintree…';

    try {
      const requestOptions = action === 'one_time'
        ? await vaultOneTimeRequest()
        : mutatesGateway ? { method: 'POST' } : { method: 'GET' };
      const response = await requestJson(path, requestOptions);
      if (!response.readable) {
        throw new Error('The server returned an unreadable response.');
      }

      const payload = response.data;
      if (payload.route) renderDecision(payload);
      renderVerification(payload);
      renderRecurringProof(payload, elements.recurringModel?.value);
      renderControlPanelLink(payload);

      if (!response.ok || response.data?.success !== true) {
        const error = new Error(
          response.data?.error?.code === 'THREE_D_SECURE_FRESH_AUTHENTICATION_REQUIRED'
            ? 'This one-off route needs a fresh bank check, which a saved card cannot skip. Start a new payment on this route instead. No money has moved.'
            : response.data?.error?.message || 'The recurring action was not completed.'
        );
        error.retrySafe = response.data?.retrySafe;
        throw error;
      }

      if (action === 'next_cycle') {
        elements.recurringActionStatus.textContent =
          'Next billing cycle paid on the recurring account.';
        setInspectorState('Next cycle paid', 'verified');
        setCheckoutStatus('Next billing cycle paid.', 'success');
      } else if (action === 'one_time') {
        const savedLabel = recurringVaultMethod === paymentMethodPayPalId ? 'PayPal account' : 'card';
        const chargedAccount = payload.route?.matched ? payload.route.account : null;
        const chargedLabel = chargedAccount?.label || 'the one-off account';
        // Compare the two accounts by ID. Without both IDs, do not claim either way.
        const sameAccount = Boolean(
          recurringAccount?.merchantAccountId &&
          chargedAccount?.merchantAccountId &&
          recurringAccount.merchantAccountId === chargedAccount.merchantAccountId
        );
        const differentAccount = Boolean(
          recurringAccount?.merchantAccountId &&
          chargedAccount?.merchantAccountId &&
          !sameAccount
        );
        if (sameAccount) {
          elements.recurringActionStatus.textContent =
            `The same saved ${savedLabel} paid a one-off charge on the same account, ${chargedLabel}.`;
          setInspectorState(`Same ${savedLabel}, same account`, 'verified');
          setCheckoutStatus(`One saved ${savedLabel}, one merchant account: the one-off charge also went to ${chargedLabel}.`, 'success');
        } else if (differentAccount) {
          elements.recurringActionStatus.textContent =
            `The same saved ${savedLabel} paid a one-off charge on a different account, ${chargedLabel}.`;
          setInspectorState(`Same ${savedLabel}, other account`, 'verified');
          setCheckoutStatus(`One saved ${savedLabel}, two merchant accounts: the one-off charge went to ${chargedLabel}.`, 'success');
        } else {
          elements.recurringActionStatus.textContent =
            `The saved ${savedLabel} paid a one-off charge on ${chargedLabel}.`;
          setInspectorState('One-off charge taken', 'verified');
          setCheckoutStatus(`One-off charge taken on ${chargedLabel}.`, 'success');
        }
      } else if (action === 'subscription_status') {
        const status = payload.subscription?.status || 'available';
        const nextDate = payload.subscription?.nextBillingDate;
        if (['canceled', 'cancelled', 'expired'].includes(
          String(status).trim().toLowerCase()
        )) {
          elements.cancelSubscriptionButton.hidden = true;
        }
        elements.recurringActionStatus.textContent = nextDate
          ? `Subscription status: ${status}. Next billing date: ${nextDate}.`
          : `Subscription status: ${status}.`;
        setInspectorState('Subscription checked', 'verified');
      } else {
        elements.recurringActionStatus.textContent =
          'Subscription cancelled. Braintree will not charge it again.';
        elements.cancelSubscriptionButton.hidden = true;
        if (elements.recurringNextLink) {
          elements.recurringNextLink.href = homeRunHref();
          elements.recurringNextLink.hidden = false;
        }
        if (typeof elements.recurringActionStatus?.focus === 'function') {
          elements.recurringActionStatus.setAttribute('tabindex', '-1');
          elements.recurringActionStatus.focus();
        }
        setInspectorState('Subscription cancelled', 'verified');
        setCheckoutStatus('Braintree subscription cancelled.', 'success');
      }
    } catch (error) {
      const retrySafe = error?.retrySafe === true;
      elements.recurringActionStatus.textContent = mutatesGateway && !retrySafe
        ? `${error.message} The result is unclear, so do not retry until you have checked the Control Panel.`
        : error.message;
      setInspectorState('Not completed', 'blocked');
      if (mutatesGateway && !retrySafe) {
        setFreshPreviewRequired(true);
        setCheckoutStatus(elements.recurringActionStatus.textContent, 'warning');
        return;
      }
    } finally {
      recurringActionRunning = false;
      if (!freshPreviewRequired) setRecurringActionButtonsDisabled(false);
    }
  }

  function paypalIntentForCurrentMode() {
    return transactionMode === 'authorize_only'
      ? 'authorize'
      : 'capture';
  }

  // Pay Later is offered on one-time checkout only. The saved-PayPal (Vault)
  // flow never gets it, because PayPal does not offer Pay Later on Vault.
  function paypalConfiguration(routePayload, { buyerCountry = '' } = {}) {
    const flow = isRecurringIntent() ? 'vault' : 'checkout';
    const intent = flow === 'vault' ? 'tokenize' : paypalIntentForCurrentMode();
    const accountId = routePayload.route.account?.merchantAccountId || 'account';
    const key = [accountId, elements.currency.value, flow, intent, buyerCountry || 'none'].join('|');
    let hash = 2166136261;
    for (let index = 0; index < key.length; index += 1) {
      hash ^= key.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }

    return {
      flow,
      intent,
      buyerCountry,
      key,
      namespace: `MerchantDemoPayPal_${(hash >>> 0).toString(36)}`,
    };
  }

  async function loadPayPalSdk(paypalCheckoutInstance, configuration) {
    const cached = paypalSdkCache.get(configuration.key);
    if (cached?.paypal) return cached.paypal;

    const options = configuration.flow === 'vault'
      ? { vault: true, intent: 'tokenize' }
      : {
          currency: elements.currency.value,
          intent: configuration.intent,
          components: 'buttons,messages',
          'enable-funding': 'paylater',
        };
    // buyer-country is a PayPal Sandbox testing parameter. It is sent only when
    // the server says the console is on Sandbox, so the labels read in English.
    if (configuration.buyerCountry) {
      options['buyer-country'] = configuration.buyerCountry;
    }
    options.dataAttributes = { namespace: configuration.namespace };

    await paypalCheckoutInstance.loadPayPalSDK(options);
    const paypal = window[configuration.namespace];
    if (!paypal?.Buttons) {
      throw new Error('The PayPal Sandbox button library did not become available.');
    }
    paypalSdkCache.set(configuration.key, {
      namespace: configuration.namespace,
      paypal,
    });
    return paypal;
  }

  // One paypal.Buttons per funding source, so the panel shows only PayPal and
  // Pay Later (never the default stack). Every callback is shared by both.
  // Returns entries for the render loop: { button, selector, container, optional }.
  function buildPayPalButtons(paypal, paypalCheckoutInstance, generation, configuration) {
    let submittedIntent = null;

    function beginApproval() {
      if (!validatePaymentAttempt()) {
        throw new Error('This payment is not ready to start.');
      }
      if (
        generation !== previewGeneration ||
        paymentRunning ||
        !isPayPalSelected()
      ) {
        throw new Error('This PayPal setup is no longer current. Check the payment again.');
      }
      submittedIntent = currentIntent();
      beginPaymentProcessing(submittedIntent, paymentMethodPayPalId, {
        invalidatePreview: false,
      });
    }

    const callbacks = {
      onApprove: async (data) => {
        if (
          generation !== previewGeneration ||
          paypalSdkConfigurationKey !== configuration.key ||
          !submittedIntent
        ) {
          finishPaymentProcessing();
          setCheckoutStatus(
            'That PayPal approval belongs to an earlier check, so nothing was sent. Check the payment again.',
            'blocked'
          );
          return;
        }

        try {
          const paymentMethod = await paypalCheckoutInstance.tokenizePayment(data);
          await submitTokenizedPayment(
            paymentMethod.nonce,
            paymentMethodPayPalId,
            submittedIntent,
            { paymentAlreadyRunning: true }
          );
        } catch (error) {
          handleClientPaymentError(error, submittedIntent, false);
          finishPaymentProcessing();
        }
      },
      onCancel: () => {
        finishPaymentProcessing();
        setInspectorState('Ready to pay', 'ready');
        setCheckoutStatus('PayPal was closed before approval. No payment was sent.', 'neutral');
        showNextStep({
          copy: 'Nothing was sent. You can approve PayPal again on this page.',
          primary: { label: 'Run the approved purchase', href: homeRunHref() },
        });
      },
      onError: (error) => {
        handleClientPaymentError(error, submittedIntent || currentIntent(), false);
        finishPaymentProcessing();
      },
    };

    if (configuration.flow === 'vault') {
      callbacks.createBillingAgreement = () => {
        beginApproval();
        return paypalCheckoutInstance.createPayment({
          flow: 'vault',
          billingAgreementDescription: 'Merchant & Co. Sandbox recurring billing agreement',
        });
      };
    } else {
      callbacks.createOrder = () => {
        beginApproval();
        return paypalCheckoutInstance.createPayment({
          flow: 'checkout',
          amount: submittedIntent.amount,
          currency: submittedIntent.currency,
          intent: configuration.intent,
        });
      };
    }

    const fundingSources = [{
      fundingSource: paypal.FUNDING?.PAYPAL ?? paymentMethodPayPalId,
      label: paymentMethodPayPalId,
      selector: '#paypal-button',
      container: elements.paypalButton,
      optional: false,
    }];
    if (configuration.flow === 'checkout') {
      fundingSources.push({
        fundingSource: paypal.FUNDING?.PAYLATER ?? 'paylater',
        label: 'paylater',
        selector: '#paypal-paylater-button',
        container: elements.paypalPaylaterButton,
        optional: true,
      });
    }

    // Only the PayPal button carries a label. The PayPal SDK rejects some label
    // values for other funding sources (it threw "Invalid label: paylater"), so
    // Pay Later gets shape and height alone and inherits PayPal's default copy.
    // A setup that throws while building an optional source is skipped, so it
    // can never block the PayPal button.
    const entries = [];
    for (const source of fundingSources) {
      const style = { color: 'gold', height: 45, shape: 'rect' };
      if (!source.optional) style.label = source.label;
      try {
        entries.push({
          button: paypal.Buttons({
            ...callbacks,
            fundingSource: source.fundingSource,
            style,
          }),
          selector: source.selector,
          container: source.container,
          optional: source.optional,
        });
      } catch (error) {
        if (!source.optional) throw error;
        hideOptionalPayPalSource(source.container);
      }
    }
    return entries;
  }

  // An optional funding source (Pay Later) that cannot render is hidden quietly.
  function hideOptionalPayPalSource(container) {
    if (!container) return;
    container.replaceChildren();
    container.hidden = true;
  }

  // Closes only the buttons it is given. Stale setups use this, so they never
  // touch a newer setup's buttons.
  async function closePayPalEntries(entries) {
    for (const entry of entries) {
      if (typeof entry.button?.close === 'function') {
        try {
          await entry.button.close();
        } catch {
          // The PayPal iframe may already have closed itself.
        }
      }
    }
  }

  // The Pay Later message sits under the buttons on one-time checkout, with the
  // amount on the page. PayPal draws the copy. Every amount gets a fresh slot in
  // the container, so no earlier PayPal node is ever reused. This SDK's Messages
  // instance has no close(), so a superseded slot is simply removed. The container
  // is shown only when this render produced content, and only the newest render
  // may show or hide it.
  async function renderPayPalMessages() {
    const token = (paypalMessagesToken += 1);

    const container = elements.paypalMessages;
    if (!container) return;
    container.replaceChildren();
    container.hidden = true;

    const amount = String(elements.amount?.value || '').trim();
    const messagesAvailable =
      paypalCurrentSetup?.flow === 'checkout' &&
      paypalCurrentSetup.payLater &&
      typeof paypalCurrentSetup.paypal.Messages === 'function' &&
      /^\d+(\.\d+)?$/.test(amount) &&
      Number(amount) > 0;
    if (!messagesAvailable || !isPayPalSelected()) return;

    const slot = document.createElement('div');
    slot.id = `paypal-messages-${token}`;
    container.append(slot);
    try {
      const messages = paypalCurrentSetup.paypal.Messages({ amount });
      await messages.render(`#${slot.id}`);
      if (token !== paypalMessagesToken || !isPayPalSelected()) {
        slot.remove();
        return;
      }
      if (slot.children.length === 0) {
        slot.remove();
        container.hidden = true;
        return;
      }
      container.hidden = false;
    } catch {
      // A message that cannot render is simply not shown.
      if (token === paypalMessagesToken) {
        slot.remove();
        container.hidden = true;
      }
    }
  }

  // Creates the Braintree Data Collector from the payment's own client. Returns
  // null when the script is unavailable, so the payment itself still works.
  async function createDataCollector(client) {
    if (!window.braintree?.dataCollector) return null;
    try {
      return await window.braintree.dataCollector.create({ client });
    } catch {
      return null;
    }
  }

  // The deviceData string travels only with the payment or recurring request.
  function deviceDataForPayment() {
    const value = dataCollectorInstance?.deviceData;
    return typeof value === 'string' && value.trim() !== '' ? value : null;
  }

  async function teardownDataCollector() {
    const instance = dataCollectorInstance;
    dataCollectorInstance = null;
    if (instance && typeof instance.teardown === 'function') {
      try {
        await instance.teardown();
      } catch {
        // A fresh route preview creates a new Data Collector.
      }
    }
  }

  async function preparePaymentMethod(routePayload, generation) {
    await teardownPaymentMethods();

    if (generation !== previewGeneration || !routePayload.route.matched) return;

    if (isPayPalSelected()) {
      await preparePayPal(routePayload, generation);
    } else {
      await prepareHostedFields(routePayload, generation);
    }
  }

  async function prepareHostedFields(routePayload, generation) {
    if (
      generation !== previewGeneration ||
      !routePayload.route.matched ||
      isPayPalSelected()
    ) {
      return;
    }

    if (cardSubscriptionBlocked()) {
      setInspectorState('Not available on this account', 'blocked');
      setCheckoutStatus(cardSubscriptionMessage(), 'blocked');
      return;
    }

    if (!window.braintree?.client || !window.braintree?.hostedFields) {
      setCheckoutStatus('The secure card fields could not load. Refresh the page and try again.', 'blocked');
      setInspectorState("Checkout didn't load", 'blocked');
      return;
    }

    if (
      threeDSecurePolicy === 'required' &&
      !window.braintree?.threeDSecure
    ) {
      setThreeDSecureStatus(
        'The bank check is required, but it could not load. No payment can be sent.',
        'failed'
      );
      setCheckoutStatus(
        'This account needs a bank check, but the bank-check tool did not load. Nothing was sent.',
        'blocked'
      );
      setInspectorState('Bank check unavailable', 'blocked');
      return;
    }

    const tokenResponse = await postJson('/api/demo/client-token', currentIntent());
    if (generation !== previewGeneration) {
      return;
    }

    if (isCatalogUnavailable(tokenResponse.data)) {
      renderCatalogUnavailable(tokenResponse.data);
      return;
    }

    if (!tokenResponse.ok || !tokenResponse.data?.clientToken) {
      setCheckoutStatus(
        tokenResponse.data?.error?.message || 'Braintree did not accept this set-up. Check the Sandbox connection and try again.',
        'blocked'
      );
      setInspectorState('Could not start', 'blocked');
      return;
    }

    if (!confirmAuthorizationRoute(routePayload, tokenResponse.data)) return;

    let pendingHostedFields = null;
    let pendingThreeDSecure = null;
    routedMerchantAccountId = routePayload.route.account?.merchantAccountId || null;

    try {
      const client = await window.braintree.client.create({
        authorization: tokenResponse.data.clientToken,
      });

      if (generation !== previewGeneration) {
        return;
      }

      // The Data Collector comes from the same client as the payment.
      const collector = await createDataCollector(client);
      if (generation !== previewGeneration) {
        await collector?.teardown?.();
        return;
      }
      dataCollectorInstance = collector;

      if (threeDSecurePolicy && window.braintree?.threeDSecure) {
        try {
          pendingThreeDSecure = await window.braintree.threeDSecure.create({
            client,
            version: 2
          });
        } catch {
          if (threeDSecurePolicy === 'required') {
            const setupError = new Error(
              'The required 3D Secure component could not be initialized.'
            );
            setupError.threeDSecureSetupFailure = true;
            throw setupError;
          }
          optionalBankCheckOff = true;
          setThreeDSecureStatus(
            'The optional bank check is unavailable. You can still pay without it.',
            'unavailable'
          );
        }
      } else if (threeDSecurePolicy === 'optional') {
        optionalBankCheckOff = true;
        setThreeDSecureStatus(
          'The optional bank check is unavailable. You can still pay without it.',
          'unavailable'
        );
      }

      if (generation !== previewGeneration) {
        await pendingThreeDSecure?.teardown?.();
        return;
      }

      pendingHostedFields = await window.braintree.hostedFields.create({
        client,
        styles: {
          input: {
            color: '#111827',
            'font-family': '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            'font-size': '16px',
          },
          ':focus': { color: '#2e2da8' },
          '.invalid': { color: '#b91c1c' },
          '.valid': { color: '#15803d' },
          '::placeholder': { color: '#6b7280' },
        },
        fields: {
          number: {
            container: '#card-number',
            placeholder: cardNumberPlaceholder(),
          },
          expirationDate: {
            container: '#expiration-date',
            placeholder: 'MM / YY',
          },
          cvv: {
            container: '#cvv',
            placeholder: '123',
          },
        },
      });

      if (generation !== previewGeneration) {
        await pendingHostedFields.teardown();
        await pendingThreeDSecure?.teardown?.();
        return;
      }

      hostedFieldsInstance = pendingHostedFields;
      threeDSecureInstance = pendingThreeDSecure;
      pendingHostedFields = null;
      pendingThreeDSecure = null;
      setFreshPreviewRequired(false);
      updateRunButtonLabel();
      setPaymentSetupAvailability(true);
      if (threeDSecureInstance) {
        setThreeDSecureStatus(readyBankCheckMessage(), 'ready');
      }
      if (isSubscriptionModel() && !hasPlansForSelectedCurrency()) {
        setCheckoutStatus(
          `Card fields are ready, but there is no plan for ${elements.currency.value}. You can still run the billing schedule yourself.`,
          'preview'
        );
      } else {
        setCheckoutStatus(
          isRecurringIntent()
            ? 'Card fields ready. The card will be checked and saved on the account we planned.'
            : 'Card fields ready. Card details go straight to Braintree, never to Merchant & Co.',
          'success'
        );
      }
    } catch (error) {
      try {
        await pendingHostedFields?.teardown?.();
      } catch {
        // A partially initialized Hosted Fields instance can already be gone.
      }
      try {
        await pendingThreeDSecure?.teardown?.();
      } catch {
        // A partially initialized 3D Secure instance can already be gone.
      }
      setPaymentSetupAvailability(false);
      if (error?.threeDSecureSetupFailure) {
        setThreeDSecureStatus(
          'The bank check could not start, so no payment can be sent.',
          'failed'
        );
        setCheckoutStatus(
          'This account needs a bank check, but it could not start. Nothing was sent.',
          'blocked'
        );
        setInspectorState('Bank check failed to start', 'blocked');
      } else {
        setCheckoutStatus('The card fields could not start. Check the payment again, then retry.', 'blocked');
        setInspectorState('Could not start', 'blocked');
      }
    }
  }

  async function preparePayPal(routePayload, generation) {
    if (
      generation !== previewGeneration ||
      !routePayload.route.matched ||
      !isPayPalSelected()
    ) {
      return;
    }

    if (!window.braintree?.client || !window.braintree?.paypalCheckout) {
      setCheckoutStatus('The PayPal component could not load. Refresh the page and try again.', 'blocked');
      setInspectorState("Checkout didn't load", 'blocked');
      return;
    }

    const tokenResponse = await postJson('/api/demo/client-token', currentIntent());
    if (generation !== previewGeneration) return;

    if (isCatalogUnavailable(tokenResponse.data)) {
      renderCatalogUnavailable(tokenResponse.data);
      return;
    }
    if (!tokenResponse.ok || !tokenResponse.data?.clientToken) {
      setCheckoutStatus(
        tokenResponse.data?.error?.message || 'Braintree did not accept the PayPal set-up. Try again.',
        'blocked'
      );
      setInspectorState('Could not start', 'blocked');
      return;
    }

    if (!confirmAuthorizationRoute(routePayload, tokenResponse.data)) return;

    // This setup's own buttons. A stale setup closes only these, never a newer one's.
    const rendered = [];
    try {
      const client = await window.braintree.client.create({
        authorization: tokenResponse.data.clientToken,
      });
      if (generation !== previewGeneration) return;

      const collector = await createDataCollector(client);
      if (generation !== previewGeneration) {
        await collector?.teardown?.();
        return;
      }
      dataCollectorInstance = collector;

      const instance = await window.braintree.paypalCheckout.create({ client });
      if (generation !== previewGeneration) {
        await instance.teardown();
        return;
      }

      paypalCheckoutInstance = instance;
      const configuration = paypalConfiguration(routePayload, {
        buyerCountry: paypalBuyerCountry(),
      });
      paypalSdkConfigurationKey = configuration.key;
      const paypal = await loadPayPalSdk(paypalCheckoutInstance, configuration);
      if (
        generation !== previewGeneration ||
        paypalSdkConfigurationKey !== configuration.key ||
        !isPayPalSelected()
      ) {
        await instance.teardown();
        return;
      }

      // Registered before any render, so a teardown can always close what rendered.
      paypalButtonInstances = rendered;
      const entries = buildPayPalButtons(paypal, paypalCheckoutInstance, generation, configuration);
      for (const entry of entries) {
        try {
          if (typeof entry.button.isEligible === 'function' && !entry.button.isEligible()) {
            if (entry.optional) {
              hideOptionalPayPalSource(entry.container);
              continue;
            }
            throw new Error('PayPal is not available in this browser.');
          }
          await entry.button.render(entry.selector);
        } catch (error) {
          if (!entry.optional) throw error;
          // Pay Later is optional: a failure hides it and PayPal carries on.
          try {
            await entry.button?.close?.();
          } catch {
            // The Pay Later iframe may not exist.
          }
          hideOptionalPayPalSource(entry.container);
          continue;
        }
        if (entry.container) entry.container.hidden = false;
        rendered.push(entry);
        if (generation !== previewGeneration || !isPayPalSelected()) {
          await closePayPalEntries(rendered);
          return;
        }
      }

      // The message only means something beside a Pay Later button, so it needs one.
      paypalCurrentSetup = {
        paypal,
        flow: configuration.flow,
        payLater: rendered.some((entry) => entry.optional),
      };
      setFreshPreviewRequired(false);
      setPaymentSetupAvailability(true);
      if (elements.paypalFlowCopy) {
        const outcome = elements.expectedOutcome.value;
        const simulated = !isRecurringIntent() && outcome !== 'approved'
          ? ` Simulated result: ${outcomeLabelFor(outcome, paymentMethodPayPalId)}. Braintree decides, and any difference is shown below.`
          : '';
        elements.paypalFlowCopy.textContent = isRecurringIntent()
          ? 'Approve the recurring agreement in PayPal. Braintree saves the approval securely for future payments.'
          : `Approve this ${elements.currency.value} payment in the PayPal Sandbox window. Braintree secures the approval.${simulated}`;
      }
      setCheckoutStatus(
        isRecurringIntent()
          ? 'PayPal is ready. Approve the agreement to start recurring billing.'
          : 'PayPal is ready. Approve the payment in the secure Sandbox window.',
        'success'
      );
      await renderPayPalMessages();
    } catch (error) {
      if (generation !== previewGeneration) {
        await closePayPalEntries(rendered);
        return;
      }
      await teardownPayPal();
      setPaymentSetupAvailability(false);
      setCheckoutStatus(
        error?.message || 'The PayPal Sandbox button could not start.',
        'blocked'
      );
      setInspectorState('Could not start', 'blocked');
    }
  }

  async function previewRoute() {
    const generation = ++previewGeneration;
    resetTransactionProof();
    renderResolvingState();
    paymentMethodRouteReady = false;
    setPaymentSetupAvailability(false);
    setInspectorState('Checking', 'waiting');
    setCheckoutStatus('Checking the merchant account and bank-check rules…');

    try {
      const response = await postJson('/api/demo/route-preview', currentIntent());
      if (generation !== previewGeneration) {
        return;
      }

      if (isCatalogUnavailable(response.data)) {
        await schedulePaymentMethodTeardown();
        renderCatalogUnavailable(response.data);
        return;
      }

      if (!response.ok || !response.data?.route) {
        throw new Error(
          response.data?.error?.message || 'The payment check did not finish.'
        );
      }

      renderDecision(response.data);
      previewFailed = false;
      syncPreviewButton();
      await schedulePaymentMethodPreparation(response.data, generation);
    } catch (error) {
      if (generation !== previewGeneration) {
        return;
      }
      previewFailed = true;
      syncPreviewButton();
      await schedulePaymentMethodTeardown();
      setInspectorState('Unavailable', 'blocked');
      setCheckoutStatus(
        error?.message || 'The payment check could not finish. Try again in a moment.',
        'blocked'
      );
    }
  }

  function selectManualScenario() {
    elements.scenarioId.value = 'manual';
    disputeScenarioSelected = false;
    setPresetSummary();
    refreshPaymentMethodPresentation();
    for (const preset of elements.presets) {
      preset.classList.remove('is-selected');
      preset.setAttribute('aria-pressed', 'false');
    }
  }

  function selectCardForUnknownRoute() {
    if (!isPayPalSelected()) return;
    elements.paymentMethodCard.checked = true;
    elements.paymentMethodPayPal.checked = false;
    updateRunButtonLabel();
    refreshPaymentMethodPresentation();
  }

  function handlePaymentMethodChange() {
    if (
      isPayPalSelected() &&
      !availablePaymentMethods.has(paymentMethodPayPalId)
    ) {
      selectCardForUnknownRoute();
      setCheckoutStatus(
        "PayPal isn't available for this account.",
        'blocked'
      );
      return;
    }

    selectManualScenario();
    if (isPayPalSelected()) {
      // Dispute presets are card tests. PayPal keeps the chosen
      // outcome, and its amount follows that outcome like a card's does.
      disputeScenarioSelected = false;
    }
    updateRecurringConfiguration();
    updateRunButtonLabel();
    refreshPaymentMethodPresentation();
    previewRoute();
  }

  for (const preset of elements.presets) {
    preset.addEventListener('click', () => {
      if (preset.disabled) return;
      const wantsPayPal = preset.dataset.paymentMethod === paymentMethodPayPalId;
      const usesCardTrigger = presetUsesCardTrigger(preset);
      const switchesToCard = !wantsPayPal && isPayPalSelected();
      if (elements.paymentMethodPayPal) {
        elements.paymentMethodPayPal.checked = wantsPayPal;
      }
      if (elements.paymentMethodCard) {
        elements.paymentMethodCard.checked = !wantsPayPal;
      }
      for (const candidate of elements.presets) {
        candidate.classList.toggle('is-selected', candidate === preset);
        candidate.setAttribute('aria-pressed', candidate === preset ? 'true' : 'false');
      }

      elements.scenarioId.value = preset.dataset.scenarioId;
      elements.currency.value = preset.dataset.currency;
      setPaymentType(preset.dataset.paymentType);
      setPresetSummary(preset.dataset.subtitle, preset.dataset.chip);
      transactionMode = preset.dataset.transactionMode || 'submit_for_settlement';
      elements.expectedOutcome.value = preset.dataset.expectedOutcome || 'approved';
      disputeScenarioSelected = preset.dataset.disputeScenario === 'true';
      if (elements.recurringModel) {
        elements.recurringModel.value =
          preset.dataset.recurringModel || 'merchant_managed';
      }
      if (elements.planId && preset.dataset.planId) {
        elements.planId.value = preset.dataset.planId;
      }
      elements.amount.value = preset.dataset.amount;
      updateCurrencyConfiguration();
      updateRecurringConfiguration();
      if (paypalCurrentSetup) renderPayPalMessages();
      previewRoute();
      if (switchesToCard) {
        setCheckoutStatus(
          usesCardTrigger
            ? 'Card selected because this payment uses a test card trigger. Checking its route…'
            : 'Card selected while this payment is checked…'
        );
      }
    });
  }

  elements.currency.addEventListener('change', () => {
    selectManualScenario();
    selectCardForUnknownRoute();
    updateCurrencyConfiguration({ resetAmount: true });
    updateRecurringConfiguration();
    previewRoute();
  });

  for (const option of elements.paymentTypeOptions) {
    option.addEventListener('change', () => {
      if (!option.checked) return;
      selectManualScenario();
      selectCardForUnknownRoute();
      if (isRecurringIntent()) {
        updateCurrencyConfiguration({ resetAmount: true });
      }
      updateRecurringConfiguration({ announce: true });
      previewRoute();
    });
  }

  elements.recurringModel?.addEventListener('change', () => {
    selectManualScenario();
    resetTransactionProof();
    updateRecurringConfiguration({ announce: true });
    previewRoute();
  });

  elements.planId?.addEventListener('change', () => {
    selectManualScenario();
    resetTransactionProof();
    updatePlanAvailability();
    syncSubscriptionPlanPrice();
    updateRunButtonLabel();
    refreshPaymentMethodPresentation();
    if (elements.planId.value) {
      setCheckoutStatus('Plan selected. Ready to start the Braintree subscription.');
    }
  });

  elements.expectedOutcome.addEventListener('change', () => {
    selectManualScenario();
    updateExpectedOutcomeConfiguration();
    previewRoute();
  });

  elements.paymentMethodCard?.addEventListener('change', handlePaymentMethodChange);
  elements.paymentMethodPayPal?.addEventListener('change', handlePaymentMethodChange);
  for (const option of elements.threeDSecureScenarioOptions) {
    option.addEventListener('change', () => {
      resetTransactionProof();
      refreshThreeDSecureScenarioHint();
      setThreeDSecureStatus(
        `${threeDSecureScenarios[selectedThreeDSecureScenario()].label} selected. Ready for the bank check.`,
        'ready'
      );
    });
  }

  // The one amount handler: it resets the proof, re-runs the bank-check and the
  // PayPal message, and asks for a fresh check only when one is required.
  elements.amount.addEventListener('input', () => {
    selectManualScenario();
    resetTransactionProof();
    updateThreeDSecurePresentation();
    if (paypalCurrentSetup) renderPayPalMessages();
    setCheckoutStatus(
      freshPreviewRequired
        ? 'Check the payment again before paying.'
        : 'Amount updated.'
    );
  });
  elements.previewButton.addEventListener('click', previewRoute);

  elements.nextCycleButton?.addEventListener('click', () =>
    performRecurringAction('next_cycle')
  );
  elements.vaultOneTimeButton?.addEventListener('click', () =>
    performRecurringAction('one_time')
  );
  elements.refreshSubscriptionButton?.addEventListener('click', () =>
    performRecurringAction('subscription_status')
  );
  elements.cancelSubscriptionButton?.addEventListener('click', () =>
    performRecurringAction('subscription_cancel')
  );

  function validatePaymentAttempt() {
    if (freshPreviewRequired) {
      setCheckoutStatus(
        'Check the payment again before trying another one.',
        'blocked'
      );
      return false;
    }

    if (isRecurringIntent() && recurringStartCompleted) {
      setCheckoutStatus(
        'This recurring payment has already started. Use the follow-up buttons, or check the payment again to start over.',
        'blocked'
      );
      return false;
    }

    if (cardSubscriptionBlocked()) {
      setCheckoutStatus(cardSubscriptionMessage(), 'blocked');
      return false;
    }

    if (!selectedPlanAvailable()) {
      setCheckoutStatus(
        `No plan for ${elements.currency.value}. Choose "You run the billing schedule" to continue.`,
        'blocked'
      );
      return false;
    }
    return true;
  }

  function beginPaymentProcessing(
    submittedIntent,
    paymentMethod,
    { invalidatePreview = true } = {}
  ) {
    paymentRunning = true;
    resetNextStep();
    resetNarration();
    if (invalidatePreview) previewGeneration += 1;
    form.setAttribute('aria-busy', 'true');
    elements.runButton.disabled = true;
    elements.runButton.setAttribute('aria-busy', 'true');
    if (elements.runButtonLabel) {
      elements.runButtonLabel.textContent = 'Processing…';
    }
    setIntentControlsDisabled(true);
    refreshPaymentMethodPresentation();
    setInspectorState('Processing', 'waiting');

    const recurring = submittedIntent.paymentType === 'recurring';
    const methodLabel = paymentMethodLabels[paymentMethod] || 'payment method';
    setCheckoutStatus(
      paymentMethod === paymentMethodCardId && useThreeDSecureForCard()
        ? recurring
          ? 'Securing the card, then checking the bank before saving it…'
          : 'Securing the card, then checking the bank before the payment is sent…'
        : recurring
          ? `Securing the ${methodLabel.toLowerCase()} details, checking the account, then starting recurring billing…`
          : `Securing the ${methodLabel.toLowerCase()} details before the payment is sent…`
    );
  }

  function finishPaymentProcessing() {
    // Disabling the run button while it has focus drops focus to the body, so
    // move it to the result instead of leaving a keyboard user nowhere.
    const active = document.activeElement;
    const focusLost = !active || active === document.body || active === elements.runButton;
    paymentRunning = false;
    form.removeAttribute('aria-busy');
    elements.runButton.removeAttribute('aria-busy');
    setIntentControlsDisabled(catalogUnavailable);
    refreshPaymentMethodPresentation();
    updateRunButtonLabel();
    if (focusLost && typeof elements.checkoutStatus?.focus === 'function') {
      elements.checkoutStatus.focus();
    }
  }

  function createThreeDSecureClientError(message) {
    const error = new Error(message);
    error.threeDSecureFailure = true;
    return error;
  }

  async function verifyCardWithThreeDSecure(
    paymentMethod,
    submittedIntent,
    generation
  ) {
    if (generation !== previewGeneration || !paymentRunning) {
      throw createThreeDSecureClientError(
        'This card was secured for an earlier check. No payment was sent. Check the payment again.'
      );
    }
    bankCheckLiabilityShifted = false;
    if (!useThreeDSecureForCard()) return paymentMethod.nonce;
    if (!threeDSecureInstance) {
      throw createThreeDSecureClientError(
        'The bank check is not ready. Check the payment again and retry.'
      );
    }
    if (
      typeof paymentMethod?.nonce !== 'string' ||
      typeof paymentMethod?.details?.bin !== 'string' ||
      paymentMethod.details.bin.trim() === ''
    ) {
      throw createThreeDSecureClientError(
        'The card details were incomplete for the bank check. No payment was sent.'
      );
    }

    setThreeDSecureStatus('Checking with the customer\'s bank…', 'authenticating');
    setCheckoutStatus(
      'Checking the card with the bank. If the bank asks the customer to confirm, follow the Sandbox page.'
    );

    let verification;
    try {
      verification = await threeDSecureInstance.verifyCard({
        amount: submittedIntent.amount,
        nonce: paymentMethod.nonce,
        bin: paymentMethod.details.bin,
        collectDeviceData: true,
        onLookupComplete(_data, next) {
          setThreeDSecureStatus(
            'Bank check looked up. Complete any challenge to continue.',
            'authenticating'
          );
          next();
        },
      });
    } catch {
      throw createThreeDSecureClientError(
        'The bank check was cancelled or did not finish. No payment was sent.'
      );
    }

    if (generation !== previewGeneration || !paymentRunning) {
      throw createThreeDSecureClientError(
        'The bank check belongs to an earlier payment. No payment was sent.'
      );
    }
    if (typeof verification?.nonce !== 'string' || verification.nonce.trim() === '') {
      throw createThreeDSecureClientError(
        'The bank check did not return a card to pay with. No payment was sent.'
      );
    }
    const explicitFailedScenario = selectedThreeDSecureScenario() === 'failed';
    if (explicitFailedScenario && verification.liabilityShifted === true) {
      throw createThreeDSecureClientError(
        'The bank check passed, but you selected Fails. Use the failure test card shown above, then try again. No payment was sent.'
      );
    }
    if (
      (threeDSecurePolicy === 'required' || explicitFailedScenario) &&
      verification.liabilityShifted !== true
    ) {
      throw createThreeDSecureClientError(
        explicitFailedScenario
          ? 'The bank check failed, as selected. No payment was sent.'
          : 'The bank check did not move liability for fraud chargebacks to the bank, which this account requires. No payment was sent.'
      );
    }

    // Braintree's answer to the browser. renderBankCheckAnswer shows the server's answer once it arrives.
    bankCheckLiabilityShifted = verification.liabilityShifted === true;
    setThreeDSecureStatus(
      bankCheckLiabilityShifted ? 'Bank check passed.' : 'Bank check finished. Sending the payment…',
      bankCheckLiabilityShifted ? 'authenticated' : 'ready'
    );
    return verification.nonce;
  }

  function handleClientPaymentError(error, submittedIntent, gatewayRequestStarted) {
    const submittedRecurring = submittedIntent?.paymentType === 'recurring';
    if (gatewayRequestStarted) {
      setFreshPreviewRequired(true);
      setInspectorState('Result unknown', 'blocked');
      setCheckoutStatus(
        submittedRecurring
          ? 'The recurring request was sent, but its result could not be confirmed. Do not retry. Check the Braintree Sandbox Control Panel, then check the payment again.'
          : 'The payment was sent, but its result could not be confirmed. Do not retry. Check the Braintree Sandbox Control Panel, then check the payment again.',
        'blocked'
      );
      return;
    }

    if (error?.threeDSecureFailure) {
      setThreeDSecureStatus('The bank check stopped the payment.', 'failed');
      renderBankCheckStoppedNextStep({});
      setInspectorState('Bank check stopped', 'blocked');
      setCheckoutStatus(
        error.message ||
          'The bank check stopped the payment. Nothing was sent, so it is safe to try again.',
        'blocked'
      );
      return;
    }

    setInspectorState('Not completed', 'blocked');
    const invalidFieldKeys = Array.isArray(error?.details?.invalidFieldKeys)
      ? error.details.invalidFieldKeys
      : [];
    const invalidFields = invalidFieldKeys.length > 0
      ? invalidFieldKeys
          .map((field) => ({
            number: 'card number',
            expirationDate: 'expiry date',
            cvv: 'security code',
          })[field] || field)
      : [];
    const paypalSelected =
      submittedIntent?.paymentMethod === paymentMethodPayPalId;
    // Hosted Fields rejects a tokenize call when every card field is empty.
    const cardFieldsEmpty = error?.code === 'HOSTED_FIELDS_FIELDS_EMPTY';
    const focusField = invalidFieldKeys.length > 0
      ? invalidFieldKeys[0]
      : cardFieldsEmpty ? 'number' : null;
    setCheckoutStatus(
      invalidFields.length > 0
        ? `Check the ${invalidFields.join(', ')} and try again.`
        : cardFieldsEmpty && !paypalSelected
          ? 'Enter the card number, expiry date and security code.'
          : paypalSelected
            ? error?.message || 'PayPal approval was not completed. You can safely try again.'
            : submittedRecurring
              ? 'Recurring billing could not start. Check the card details and try again.'
              : 'The payment could not be completed. Check the card details and try again.',
      'blocked'
    );
    if (
      focusField &&
      typeof hostedFieldsInstance?.focus === 'function'
    ) {
      try {
        hostedFieldsInstance.focus(focusField, () => undefined);
      } catch {
        // The status message remains the fallback if the hosted iframe cannot focus.
      }
    }
  }

  async function submitTokenizedPayment(
    nonce,
    paymentMethod,
    submittedIntent,
    { paymentAlreadyRunning = false } = {}
  ) {
    if (!paymentAlreadyRunning) {
      beginPaymentProcessing(submittedIntent, paymentMethod);
    }
    const submittedRecurring = submittedIntent.paymentType === 'recurring';
    let gatewayRequestStarted = false;

    try {
      setInspectorState('Sending', 'waiting');
      const authenticatedCard =
        paymentMethod === paymentMethodCardId && useThreeDSecureForCard();
      setCheckoutStatus(
        authenticatedCard
          ? submittedRecurring
            ? `${bankCheckFinishedPrefix()} Saving the card and starting billing…`
            : `${bankCheckFinishedPrefix()} Sending the payment…`
          : submittedRecurring
            ? 'Card secured. Saving it and starting billing…'
            : 'Card secured. Sending the payment…'
      );
      gatewayRequestStarted = true;
      const response = submittedRecurring
        ? await postJson(
            '/api/demo/recurring/start',
            recurringStartRequest(nonce, submittedIntent)
          )
        : await postJson('/api/demo/payments/one-time', {
            ...submittedIntent,
            paymentMethod,
            paymentMethodNonce: nonce,
            ...(deviceDataForPayment() ? { deviceData: deviceDataForPayment() } : {}),
          });

      if (isCatalogUnavailable(response.data)) {
        renderCatalogUnavailable(response.data);
        return;
      }

      const outcomeUncertain =
        !response.readable ||
        (response.status >= 500 &&
          response.data?.error?.code !== 'AUDIT_PERSISTENCE_FAILED' &&
          response.data?.retrySafe !== true);
      if (submittedRecurring) {
        renderRecurringResult(response.data, response.ok, outcomeUncertain);
      } else {
        renderPaymentResult(response.data, response.ok, outcomeUncertain);
      }
    } catch (error) {
      handleClientPaymentError(error, submittedIntent, gatewayRequestStarted);
    } finally {
      finishPaymentProcessing();
    }
  }

  // Authentication Insight is requested for the account the payment is routed to.
  function authenticationInsightOptions() {
    return routedMerchantAccountId
      ? { authenticationInsight: { merchantAccountId: routedMerchantAccountId } }
      : undefined;
  }

  // Shown before the bank check: what Braintree's Authentication Insight reports
  // for this card. It never says the result decides the bank check.
  function showRegulationEnvironment(paymentMethod) {
    if (!elements.regulationCopy) return;
    const environment = paymentMethod?.authenticationInsight?.regulationEnvironment;
    const key = typeof environment === 'string' ? environment.trim().toLowerCase() : '';
    elements.regulationCopy.textContent = Object.hasOwn(regulationLabels, key)
      ? regulationLabels[key]
      : regulationNotReported;
    elements.regulationCopy.hidden = !authenticationInsightOptions();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (!validatePaymentAttempt()) return;
    if (isPayPalSelected()) {
      setCheckoutStatus('Use the PayPal button to approve this payment.', 'blocked');
      return;
    }

    if (!form.reportValidity() || !hostedFieldsInstance || paymentRunning) {
      if (!hostedFieldsInstance) {
        setCheckoutStatus('Wait for the secure card fields and complete the card details.', 'blocked');
      }
      return;
    }

    const submittedIntent = currentIntent();
    beginPaymentProcessing(submittedIntent, 'card');
    const attemptGeneration = previewGeneration;

    try {
      const paymentMethod = await hostedFieldsInstance.tokenize(
        authenticationInsightOptions()
      );
      showRegulationEnvironment(paymentMethod);
      const paymentMethodNonce = await verifyCardWithThreeDSecure(
        paymentMethod,
        submittedIntent,
        attemptGeneration
      );
      await submitTokenizedPayment(
        paymentMethodNonce,
        'card',
        submittedIntent,
        { paymentAlreadyRunning: true }
      );
    } catch (error) {
      handleClientPaymentError(error, submittedIntent, false);
    } finally {
      if (paymentRunning) finishPaymentProcessing();
    }
  });

  for (const button of elements.refreshButtons) {
    button.addEventListener('click', refreshCatalog);
  }

  // Copy buttons: Hosted Fields iframes cannot be filled by a script, so the
  // presenter copies the number and pastes it into the card field.
  function selectElementText(element) {
    if (!element || typeof document.createRange !== 'function') return;
    if (typeof window.getSelection !== 'function') return;
    try {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    } catch {
      // The status message explains the manual fallback.
    }
  }

  function setCopyStatus(message) {
    if (elements.copyStatus) elements.copyStatus.textContent = message;
  }

  function flashCopied(button) {
    button.textContent = copiedLabel;
    if (typeof window.setTimeout === 'function') {
      window.setTimeout(() => {
        button.textContent = copyButtonLabel;
      }, 2000);
    }
  }

  async function copyCardNumber(button, source) {
    const value = String(source?.textContent || '').replace(/\s+/g, ' ').trim();
    if (!value) return;

    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clipboard && typeof clipboard.writeText === 'function') {
      try {
        await clipboard.writeText(value);
        flashCopied(button);
        setCopyStatus(`Copied ${value}. Paste it into Card number.`);
        return;
      } catch {
        // Fall through to the selection fallback below.
      }
    }

    selectElementText(source);
    setCopyStatus(`Copying is not available in this browser. The number ${value} is selected: press Ctrl+C or Cmd+C.`);
  }

  function bindCopyButton(button, readSource) {
    if (!button) return;
    button.addEventListener('click', () => {
      copyCardNumber(button, readSource());
    });
  }

  bindCopyButton(elements.copyStandardCardButton, () => elements.standardCardNumber);
  bindCopyButton(elements.copyDisputeCardButton, () => elements.disputeCardNumber);
  bindCopyButton(elements.copyThreeDSecureCardButton, () => elements.threeDSecureCardNumber);

  // The routing proof stays beside the form only while the whole panel fits
  // the viewport (the 96px allows the header and margins). A taller panel stays
  // in the page flow, so nothing is cut off behind an inner scroll box.
  // Guarded for browsers and test shims without matchMedia or ResizeObserver.
  const inspectorPanel = document.querySelector('.inspector-panel');
  function syncInspectorSticky() {
    if (!inspectorPanel) return;
    const wide = typeof window.matchMedia === 'function' &&
      window.matchMedia('(min-width: 1024px)').matches;
    const fits = inspectorPanel.offsetHeight <= window.innerHeight - 96;
    inspectorPanel.classList.toggle('is-sticky', Boolean(wide && fits));
  }
  if (inspectorPanel) {
    syncInspectorSticky();
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('resize', syncInspectorSticky);
    }
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(syncInspectorSticky).observe(inspectorPanel);
    }
  }

  updateCurrencyConfiguration();
  updateRecurringConfiguration();
  if (!catalogAvailableAtLoad) {
    renderCatalogUnavailable({
      error: {
        code: 'CATALOG_UNAVAILABLE',
        message: "Braintree isn't reachable. Try again to re-enable payments.",
      },
    });
    return;
  }

  // A deep link (/demo/payments?preset=...) marks its preset server-side.
  // Clicking it here runs the same path as a presenter's click, which also
  // checks the route.
  const preselectedPreset = elements.presets.find(
    (preset) => preset.dataset.preselected === 'true'
  );
  if (preselectedPreset) {
    preselectedPreset.click();
    return;
  }
  previewRoute();
})();
