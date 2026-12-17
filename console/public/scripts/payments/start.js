/*
 * Start-up wiring for the payment runner on /demo/payments: connects every control
 * to the function that handles it, places the inspector beside the form on wide
 * screens, and runs the first route check (or the deep-linked preset). A classic
 * script loaded last by console/views/payments.hbs, after every other payments/
 * script, card.js included. It does nothing on a page without the payment form.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    isRecurringIntent,
    setCheckoutStatus,
    updateThreeDSecurePresentation,
    updateRunButtonLabel,
    updatePlanAvailability,
    syncSubscriptionPlanPrice,
    refreshPaymentMethodPresentation,
    updateCurrencyConfiguration,
    updateRecurringConfiguration,
    updateExpectedOutcomeConfiguration,
    selectManualScenario,
    selectCardForUnknownRoute,
    resetTransactionProof,
    choosePreset,
    handlePaymentMethodChange,
    chooseThreeDSecureScenario,
    renderPayPalMessages,
    previewRoute,
    performRecurringAction,
    submitCardPayment,
    refreshCatalog,
    renderCatalogUnavailable,
  } = runner;

  if (!elements.form) return;

  for (const preset of elements.presets) {
    preset.addEventListener('click', () => choosePreset(preset));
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
    option.addEventListener('change', chooseThreeDSecureScenario);
  }

  // The one amount handler: it resets the proof, re-runs the bank-check and the
  // PayPal message, and asks for a fresh check only when one is required.
  elements.amount.addEventListener('input', () => {
    selectManualScenario();
    resetTransactionProof();
    updateThreeDSecurePresentation();
    if (state.paypalCurrentSetup) renderPayPalMessages();
    setCheckoutStatus(
      state.freshPreviewRequired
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

  elements.form.addEventListener('submit', submitCardPayment);

  for (const button of elements.refreshButtons) {
    button.addEventListener('click', refreshCatalog);
  }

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
  if (!runner.catalogAvailableAtLoad) {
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
