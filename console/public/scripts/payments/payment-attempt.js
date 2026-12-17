/*
 * One payment attempt on the payment runner, whatever the method: the checks
 * before it is sent, the busy state while it runs, the client-side errors, and
 * the request that sends the tokenized payment to the server. A classic script
 * loaded after state.js by console/views/payments.hbs; the card and PayPal
 * flows call it once they hold a payment nonce.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    labels,
    isRecurringIntent,
    setCheckoutStatus,
    setInspectorState,
    setFreshPreviewRequired,
    setThreeDSecureStatus,
    postJson,
  } = runner;
  const { narration } = runner;
  const { paymentMethodCardId, paymentMethodPayPalId } = runner.constants;

  function validatePaymentAttempt() {
    if (state.freshPreviewRequired) {
      setCheckoutStatus(
        'Check the payment again before trying another one.',
        'blocked'
      );
      return false;
    }

    if (isRecurringIntent() && state.recurringStartCompleted) {
      setCheckoutStatus(
        'This recurring payment has already started. Use the follow-up buttons, or check the payment again to start over.',
        'blocked'
      );
      return false;
    }

    if (runner.cardSubscriptionBlocked()) {
      setCheckoutStatus(runner.cardSubscriptionMessage(), 'blocked');
      return false;
    }

    if (!runner.selectedPlanAvailable()) {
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
    state.paymentRunning = true;
    runner.resetNextStep();
    narration.reset();
    if (invalidatePreview) state.previewGeneration += 1;
    elements.form.setAttribute('aria-busy', 'true');
    elements.runButton.disabled = true;
    elements.runButton.setAttribute('aria-busy', 'true');
    if (elements.runButtonLabel) {
      elements.runButtonLabel.textContent = 'Processing…';
    }
    runner.setIntentControlsDisabled(true);
    runner.refreshPaymentMethodPresentation();
    setInspectorState('Processing', 'waiting');

    const recurring = submittedIntent.paymentType === 'recurring';
    const methodLabel = labels.paymentMethod[paymentMethod] || 'payment method';
    setCheckoutStatus(
      paymentMethod === paymentMethodCardId && runner.useThreeDSecureForCard()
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
    state.paymentRunning = false;
    elements.form.removeAttribute('aria-busy');
    elements.runButton.removeAttribute('aria-busy');
    runner.setIntentControlsDisabled(state.catalogUnavailable);
    runner.refreshPaymentMethodPresentation();
    runner.updateRunButtonLabel();
    if (focusLost && typeof elements.checkoutStatus?.focus === 'function') {
      elements.checkoutStatus.focus();
    }
  }

  // Errors raised before the request reached the gateway are shown beside the card
  // fields. An error after it was sent says the result is unknown, and nothing retries.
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
      runner.renderBankCheckStoppedNextStep({});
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
      typeof state.hostedFieldsInstance?.focus === 'function'
    ) {
      try {
        state.hostedFieldsInstance.focus(focusField, () => undefined);
      } catch {
        // The status message remains the fallback if the hosted iframe cannot focus.
      }
    }
  }

  // Sends one tokenized payment (card or PayPal nonce) to the server, one-time or recurring.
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
        paymentMethod === paymentMethodCardId && runner.useThreeDSecureForCard();
      setCheckoutStatus(
        authenticatedCard
          ? submittedRecurring
            ? `${runner.bankCheckFinishedPrefix()} Saving the card and starting billing…`
            : `${runner.bankCheckFinishedPrefix()} Sending the payment…`
          : submittedRecurring
            ? 'Card secured. Saving it and starting billing…'
            : 'Card secured. Sending the payment…'
      );
      gatewayRequestStarted = true;
      const response = submittedRecurring
        ? await postJson(
            '/api/demo/recurring/start',
            runner.recurringStartRequest(nonce, submittedIntent)
          )
        : await postJson('/api/demo/payments/one-time', {
            ...submittedIntent,
            paymentMethod,
            paymentMethodNonce: nonce,
            ...(runner.deviceDataForPayment() ? { deviceData: runner.deviceDataForPayment() } : {}),
          });

      if (runner.isCatalogUnavailable(response.data)) {
        runner.renderCatalogUnavailable(response.data);
        return;
      }

      const outcomeUncertain =
        !response.readable ||
        (response.status >= 500 &&
          response.data?.error?.code !== 'AUDIT_PERSISTENCE_FAILED' &&
          response.data?.retrySafe !== true);
      if (submittedRecurring) {
        runner.renderRecurringResult(response.data, response.ok, outcomeUncertain);
      } else {
        runner.renderPaymentResult(response.data, response.ok, outcomeUncertain);
      }
    } catch (error) {
      handleClientPaymentError(error, submittedIntent, gatewayRequestStarted);
    } finally {
      finishPaymentProcessing();
    }
  }

  Object.assign(runner, {
    validatePaymentAttempt,
    beginPaymentProcessing,
    finishPaymentProcessing,
    handleClientPaymentError,
    submitTokenizedPayment,
  });
})();
