/*
 * The route check on the payment runner: "Check the payment" asks the server
 * which merchant account takes this payment, shows the decision in plain words,
 * and prepares the card or PayPal set-up for it. A classic script loaded after
 * state.js by console/views/payments.hbs; the check is triggered from
 * payments/start.js and from the preset and form changes.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    labels,
    currentIntent,
    selectedPaymentMethod,
    currentPaymentType,
    isPayPalSelected,
    postJson,
    setInspectorState,
    setCheckoutStatus,
    setThreeDSecureStatus,
    setFreshPreviewRequired,
    syncPreviewButton,
  } = runner;
  const { paymentMethodCardId, paymentMethodPayPalId } = runner.constants;

  // Before the check on the paid attempt: the server's answer must match what was previewed.
  function confirmAuthorizationRoute(preview, authorization) {
    const expected = preview.route;
    const actual = authorization.route;
    const method = selectedPaymentMethod();
    const policy = runner.normalizeThreeDSecurePolicy(expected?.account?.threeDSecurePolicy);
    const matches = expected?.matched === true && actual?.matched === true &&
      typeof expected.account?.merchantAccountId === 'string' &&
      expected.account.merchantAccountId.length > 0 &&
      actual.account?.merchantAccountId === expected.account.merchantAccountId &&
      actual.intent?.currency === expected.intent?.currency &&
      actual.intent?.paymentType === expected.intent?.paymentType &&
      actual.intent?.currency === elements.currency.value &&
      actual.intent?.paymentType === currentPaymentType() &&
      policy !== null && runner.normalizeThreeDSecurePolicy(actual.account?.threeDSecurePolicy) === policy &&
      authorization.request?.paymentMethod === method &&
      Array.isArray(actual.account?.paymentMethods) && actual.account.paymentMethods.includes(method);
    if (matches) return true;

    setFreshPreviewRequired(true);
    runner.setPaymentSetupAvailability(false);
    setInspectorState('Check again', 'blocked');
    setCheckoutStatus(
      'The account or bank check rules changed since this payment was checked, so nothing was sent. Check the payment again before continuing.',
      'blocked'
    );
    return false;
  }

  function renderResolvingState() {
    const intent = currentIntent();
    state.threeDSecurePolicy = null;
    state.paymentMethodRouteReady = false;
    runner.updateThreeDSecurePresentation();
    const mode = labels.transactionMode[intent.transactionMode] || intent.transactionMode;
    const method = labels.paymentMethod[intent.paymentMethod] || intent.paymentMethod;
    elements.intentSummary.textContent = `${intent.currency}, ${labels.paymentType[intent.paymentType] || intent.paymentType}, ${method}, ${mode}`;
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

  // The intent, account and reason lines above the payment form.
  function showDecisionSummary(payload) {
    const route = payload.route;
    const request = payload.request || {};
    const paymentType = labels.paymentType[route.intent.paymentType] || route.intent.paymentType;
    const modeLabel =
      labels.transactionMode[request.transactionMode] || request.transactionMode;
    const method =
      labels.paymentMethod[request.paymentMethod] || request.paymentMethod;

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
  }

  // The payment methods the matched account takes. Card is always offered.
  function offeredPaymentMethods(route) {
    const configuredMethods = Array.isArray(route.account?.paymentMethods)
      ? route.account.paymentMethods.filter((paymentMethod) =>
          [paymentMethodCardId, paymentMethodPayPalId].includes(paymentMethod)
        )
      : [paymentMethodCardId];
    return new Set(
      configuredMethods.includes(paymentMethodCardId) ? configuredMethods : [paymentMethodCardId]
    );
  }

  // No account takes the payment, so nothing can be paid and nothing goes to Braintree.
  function showStoppedDecision() {
    state.paymentMethodRouteReady = false;
    state.availablePaymentMethods = new Set([paymentMethodCardId]);
    runner.refreshPaymentMethodPresentation();
    setInspectorState('Stopped: no account', 'blocked');
    setThreeDSecureStatus('No bank check, because no account takes this payment.', 'unavailable');
    setCheckoutStatus('Nothing will be sent to Braintree, because no merchant account takes this payment.', 'blocked');
  }

  // A matched account: offer its methods, then the card or PayPal set-up follows.
  function showReadyDecision(route, recurring) {
    state.availablePaymentMethods = offeredPaymentMethods(route);
    if (!state.availablePaymentMethods.has(selectedPaymentMethod())) {
      elements.paymentMethodCard.checked = true;
      if (elements.paymentMethodPayPal) elements.paymentMethodPayPal.checked = false;
    }
    state.paymentMethodRouteReady = true;
    runner.refreshPaymentMethodPresentation();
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

  // Shows the server's route decision on the page, then the set-up it allows.
  function renderDecision(payload) {
    const route = payload.route;
    showDecisionSummary(payload);
    state.threeDSecurePolicy = route.matched
      ? runner.normalizeThreeDSecurePolicy(route.account?.threeDSecurePolicy)
      : null;
    runner.updateRunButtonLabel();

    const recurring = route.intent.paymentType === 'recurring';
    if (elements.recurringNotice) elements.recurringNotice.hidden = !recurring;
    elements.noRouteNotice.hidden = route.matched;

    if (route.matched) {
      showReadyDecision(route, recurring);
    } else {
      showStoppedDecision();
    }
  }

  // Checks the route for the form as it stands, then prepares the card or PayPal set-up.
  async function previewRoute() {
    const generation = ++state.previewGeneration;
    runner.resetTransactionProof();
    renderResolvingState();
    state.paymentMethodRouteReady = false;
    runner.setPaymentSetupAvailability(false);
    setInspectorState('Checking', 'waiting');
    setCheckoutStatus('Checking the merchant account and bank check rules…');

    try {
      const response = await postJson('/api/demo/route-preview', currentIntent());
      if (generation !== state.previewGeneration) {
        return;
      }

      if (runner.isCatalogUnavailable(response.data)) {
        await runner.schedulePaymentMethodTeardown();
        runner.renderCatalogUnavailable(response.data);
        return;
      }

      if (!response.ok || !response.data?.route) {
        throw new Error(
          response.data?.error?.message || 'The payment check did not finish.'
        );
      }

      renderDecision(response.data);
      state.previewFailed = false;
      syncPreviewButton();
      await runner.schedulePaymentMethodPreparation(response.data, generation);
    } catch (error) {
      if (generation !== state.previewGeneration) {
        return;
      }
      state.previewFailed = true;
      syncPreviewButton();
      await runner.schedulePaymentMethodTeardown();
      setInspectorState('Unavailable', 'blocked');
      setCheckoutStatus(
        error?.message || 'The payment check could not finish. Try again in a moment.',
        'blocked'
      );
    }
  }

  Object.assign(runner, {
    confirmAuthorizationRoute,
    renderDecision,
    previewRoute,
  });
})();
