/*
 * The recurring side of the payment runner: the first payment that saves a card
 * or PayPal account, the follow-up buttons (next cycle, one-off charge from the
 * saved method, subscription status and cancel) and the proof that shows which
 * model and charge source were used. A classic script loaded after state.js by
 * console/views/payments.hbs; payments/payment-attempt.js sends the start request.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    labels,
    currentIntent,
    isSubscriptionModel,
    selectedPaymentMethod,
    setInspectorState,
    setCheckoutStatus,
    setFreshPreviewRequired,
    setThreeDSecureStatus,
    requestJson,
    postJson,
  } = runner;
  const { paymentMethodPayPalId } = runner.constants;

  function recurringStartRequest(nonce, intent = currentIntent()) {
    const deviceData = runner.deviceDataForPayment();
    return {
      ...intent,
      recurringModel: elements.recurringModel?.value || 'merchant_managed',
      planId: isSubscriptionModel() ? elements.planId?.value || null : null,
      nonce,
      ...(deviceData ? { deviceData } : {}),
    };
  }

  // The saved-method label names the method the customer actually used.
  function vaultChargeLabel(paymentMethod) {
    return paymentMethod === paymentMethodPayPalId
      ? 'One-off charge using the saved PayPal account'
      : 'One-off charge using the saved card';
  }

  function resetRecurringProof() {
    state.currentRecurringEventId = null;
    state.recurringStartCompleted = false;
    state.recurringAccount = null;
    state.completedPaymentMethod = null;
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

  function renderRecurringProof(payload, fallbackModel) {
    if (!elements.recurringProof) return;

    const model = payload?.recurringModel || fallbackModel ||
      elements.recurringModel?.value || 'merchant_managed';
    const source = payload?.transactionSource || payload?.vaultUsage || null;
    elements.recurringProof.hidden = false;
    elements.recurringModelProof.textContent =
      labels.recurringModel[model] || model;
    const sourceLabel = source === 'one_time_from_vault'
      ? vaultChargeLabel(payload?.request?.paymentMethod || state.recurringVaultMethod)
      : labels.transactionSource[source];
    elements.transactionSourceProof.textContent = sourceLabel ||
      (model === 'braintree_subscription'
        ? 'Not applicable: Braintree runs the schedule'
        : 'Not applicable');
  }

  function configureRecurringActions(model, payload) {
    const subscription = model === 'braintree_subscription';
    const subscriptionStatus = String(payload?.subscription?.status || '').toLowerCase();
    const paymentMethod =
      payload?.request?.paymentMethod || state.completedPaymentMethod || 'card';

    elements.recurringActions.hidden = false;
    elements.nextCycleButton.hidden = subscription;
    state.recurringVaultMethod = paymentMethod;
    elements.vaultOneTimeButton.hidden = false;
    elements.vaultOneTimeButton.textContent = paymentMethod === paymentMethodPayPalId
      ? 'Charge a one-time payment with this PayPal account'
      : 'Charge a one-time payment with this card';
    elements.refreshSubscriptionButton.hidden = !subscription;
    elements.cancelSubscriptionButton.hidden =
      !subscription || ['canceled', 'cancelled', 'expired'].includes(subscriptionStatus);
    setRecurringActionButtonsDisabled(false);
  }

  // Shows everything the server returned about the start: the decision, the proof,
  // the expected result and the narration. Returns the recurring model it used.
  function renderRecurringEvidence(payload) {
    if (payload?.route) runner.renderDecision(payload);

    runner.renderVerification(payload);
    runner.expectedReturned.render(payload);
    runner.narration.render(payload.narration);
    runner.renderControlPanelLink(payload);
    runner.revealInspectorIfAbove();

    const model = payload?.recurringModel ||
      elements.recurringModel?.value || 'merchant_managed';
    renderRecurringProof(payload, model);
    return model;
  }

  // The account the recurring start charged. A one-off charge is compared with it.
  function recurringAccountFrom(payload) {
    if (!payload?.route?.matched) return null;
    return {
      merchantAccountId: payload.route.account?.merchantAccountId || null,
      label: payload.route.account?.label || 'the recurring account',
    };
  }

  // Keeps the saved start: the buttons for later actions, and the status wording.
  function showRecurringSaved(payload, model, eventId) {
    state.currentRecurringEventId = eventId;
    state.recurringStartCompleted = true;
    state.recurringAccount = recurringAccountFrom(payload);
    state.completedPaymentMethod =
      payload?.request?.paymentMethod || selectedPaymentMethod();
    runner.setPaymentSetupAvailability(false);
    configureRecurringActions(model, payload);

    const isSubscription = model === 'braintree_subscription';
    const methodLabel =
      labels.paymentMethod[state.completedPaymentMethod] || 'Payment method';
    elements.recurringActionStatus.textContent = isSubscription
      ? 'Subscription started. You can check its status or cancel it from here.'
      : state.completedPaymentMethod === paymentMethodPayPalId
        ? 'First payment taken. The PayPal account is saved for the next billing cycle.'
        : 'First payment taken. The same saved card can pay the next cycle or a one-off charge.';
    setInspectorState(
      isSubscription ? 'Subscription started' : 'First payment confirmed',
      'verified'
    );
    setCheckoutStatus(
      isSubscription
        ? `${methodLabel} saved and the Braintree subscription started on the account we planned.`
        : `${methodLabel} saved and the first payment taken on the account we planned.`,
      'success'
    );
  }

  // Braintree completed the request but the record was not kept, so a retry would charge again.
  function showRecurringNotSaved(auditWarning) {
    setFreshPreviewRequired(true);
    elements.recurringActions.hidden = true;
    setInspectorState('Processed, not saved', 'preview');
    setCheckoutStatus(
      auditWarning ||
        'Braintree completed the request, but this demo could not save a record of it. Do not retry; check the Control Panel first.',
      'warning'
    );
  }

  // A bank check that stopped the card being saved, shown on the bank-check line.
  function showCardSaveBankCheckStopped(message) {
    setFreshPreviewRequired(false);
    setThreeDSecureStatus('Bank check stopped the card being saved.', 'failed');
    setInspectorState('Bank check stopped', 'blocked');
    setCheckoutStatus(message, 'blocked');
  }

  // Whether the result is unknown, so the buyer must check the Control Panel before retrying.
  function isRetryUnsafe(payload, outcomeUncertain) {
    return outcomeUncertain ||
      payload?.retrySafe === false ||
      payload?.error?.code === 'ROUTE_VERIFICATION_FAILED' ||
      payload?.error?.code === 'BRAINTREE_REQUEST_FAILED';
  }

  // Explains a start that was not completed.
  function showRecurringFailure(payload, outcomeUncertain) {
    const message = payload?.error?.message ||
      payload?.braintreeResult?.message ||
      'The recurring payment was not completed.';
    if (
      payload?.error?.code === 'THREE_D_SECURE_REQUIRED' ||
      payload?.error?.code === 'THREE_D_SECURE_AUTHENTICATION_FAILED'
    ) {
      showCardSaveBankCheckStopped(message);
      return;
    }
    if (isRetryUnsafe(payload, outcomeUncertain)) {
      setFreshPreviewRequired(true);
      setInspectorState('Result unknown', 'blocked');
      setCheckoutStatus(
        `${message} Do not retry until you have checked the Braintree Sandbox Control Panel, then check the payment again.`,
        'warning',
      );
      return;
    }
    setInspectorState('Not completed', 'blocked');
    setCheckoutStatus(message, 'blocked');
  }

  function renderRecurringResult(payload, httpOk, outcomeUncertain = false) {
    const model = renderRecurringEvidence(payload);

    if (httpOk && payload?.success === true) {
      const eventId = typeof payload.auditEventId === 'string'
        ? payload.auditEventId.trim()
        : '';
      // A saved start whose record could not be written must not be treated as saved.
      const auditWarning = runner.auditWarningFor(payload);
      if (eventId !== '' && !auditWarning) {
        showRecurringSaved(payload, model, eventId);
      } else {
        showRecurringNotSaved(auditWarning);
      }
      return;
    }

    showRecurringFailure(payload, outcomeUncertain);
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
      collector = await runner.createDataCollector(client);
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
    if (state.recurringVaultMethod !== paymentMethodPayPalId) {
      return { method: 'POST' };
    }
    const deviceData = await collectVaultDeviceData();
    return deviceData
      ? { method: 'POST', headers: json, body: JSON.stringify({ deviceData }) }
      : { method: 'POST' };
  }

  // Asks before cancelling a subscription. Returns false when the buyer dismissed it.
  function confirmRecurringAction(action) {
    if (
      action === 'subscription_cancel' &&
      typeof window.confirm === 'function' &&
      !window.confirm(
        'Cancel this Braintree Sandbox subscription? Future billing cycles will stop.'
      )
    ) {
      elements.recurringActionStatus.textContent =
        'Cancellation dismissed. The subscription was not changed.';
      return false;
    }
    return true;
  }

  // The server path for an action on the saved start. Undefined for an unknown action.
  function recurringActionPath(action) {
    const encodedEventId = encodeURIComponent(state.currentRecurringEventId);
    const paths = {
      next_cycle: `/api/demo/recurring/events/${encodedEventId}/next-cycle`,
      one_time: `/api/demo/recurring/events/${encodedEventId}/one-time`,
      subscription_status: `/api/demo/recurring/subscriptions/${encodedEventId}`,
      subscription_cancel: `/api/demo/recurring/subscriptions/${encodedEventId}/cancel`,
    };
    return paths[action];
  }

  // The error for a response that did not complete the action, carrying whether a retry is safe.
  function recurringActionFailure(data) {
    const error = new Error(
      data?.error?.code === 'THREE_D_SECURE_FRESH_AUTHENTICATION_REQUIRED'
        ? 'This one-off route needs a fresh bank check, which a saved card cannot skip. Start a new payment on this route instead. No money has moved.'
        : data?.error?.message || 'The recurring action was not completed.'
    );
    error.retrySafe = data?.retrySafe;
    return error;
  }

  // Sends the action and shows the decision, the proof and the control-panel link.
  // Throws when the action did not complete.
  async function sendRecurringAction(action, path, mutatesGateway) {
    const requestOptions = action === 'one_time'
      ? await vaultOneTimeRequest()
      : mutatesGateway ? { method: 'POST' } : { method: 'GET' };
    const response = await requestJson(path, requestOptions);
    if (!response.readable) {
      throw new Error('The server returned an unreadable response.');
    }

    const payload = response.data;
    if (payload.route) runner.renderDecision(payload);
    runner.renderVerification(payload);
    renderRecurringProof(payload, elements.recurringModel?.value);
    runner.renderControlPanelLink(payload);

    if (!response.ok || response.data?.success !== true) {
      throw recurringActionFailure(response.data);
    }
    return payload;
  }

  // Shows what a completed action did on the accounts.
  function renderRecurringActionResult(action, payload) {
    if (action === 'next_cycle') {
      showNextCyclePaid();
    } else if (action === 'one_time') {
      showOneTimeCharge(payload);
    } else if (action === 'subscription_status') {
      showSubscriptionStatus(payload);
    } else {
      showSubscriptionCancelled();
    }
  }

  function showNextCyclePaid() {
    elements.recurringActionStatus.textContent =
      'Next billing cycle paid on the recurring account.';
    setInspectorState('Next cycle paid', 'verified');
    setCheckoutStatus('Next billing cycle paid.', 'success');
  }

  // Compares the account that took the one-off charge with the account of the saved start.
  // Without both IDs, neither claim is made.
  function chargedAccountRelation(chargedAccount) {
    const savedAccountId = state.recurringAccount?.merchantAccountId;
    const chargedAccountId = chargedAccount?.merchantAccountId;
    if (!savedAccountId || !chargedAccountId) return 'unknown';
    return savedAccountId === chargedAccountId ? 'same' : 'other';
  }

  function showOneTimeCharge(payload) {
    const savedLabel = state.recurringVaultMethod === paymentMethodPayPalId ? 'PayPal account' : 'card';
    const chargedAccount = payload.route?.matched ? payload.route.account : null;
    const chargedLabel = chargedAccount?.label || 'the one-off account';
    const relation = chargedAccountRelation(chargedAccount);

    if (relation === 'same') {
      elements.recurringActionStatus.textContent =
        `The same saved ${savedLabel} paid a one-off charge on the same account, ${chargedLabel}.`;
      setInspectorState(`Same ${savedLabel}, same account`, 'verified');
      setCheckoutStatus(`One saved ${savedLabel}, one merchant account: the one-off charge also went to ${chargedLabel}.`, 'success');
    } else if (relation === 'other') {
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
  }

  function showSubscriptionStatus(payload) {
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
  }

  // Moves focus to the status line and offers the way back to a new payment.
  function showSubscriptionCancelled() {
    elements.recurringActionStatus.textContent =
      'Subscription cancelled. Braintree will not charge it again.';
    elements.cancelSubscriptionButton.hidden = true;
    if (elements.recurringNextLink) {
      elements.recurringNextLink.href = runner.homeRunHref();
      elements.recurringNextLink.hidden = false;
    }
    if (typeof elements.recurringActionStatus?.focus === 'function') {
      elements.recurringActionStatus.setAttribute('tabindex', '-1');
      elements.recurringActionStatus.focus();
    }
    setInspectorState('Subscription cancelled', 'verified');
    setCheckoutStatus('Braintree subscription cancelled.', 'success');
  }

  // A failed action. A charge or cancel whose result is unclear must not be retried.
  function showRecurringActionError(error, mutatesGateway) {
    const retrySafe = error?.retrySafe === true;
    elements.recurringActionStatus.textContent = mutatesGateway && !retrySafe
      ? `${error.message} The result is unclear, so do not retry until you have checked the Control Panel.`
      : error.message;
    setInspectorState('Not completed', 'blocked');
    if (mutatesGateway && !retrySafe) {
      setFreshPreviewRequired(true);
      setCheckoutStatus(elements.recurringActionStatus.textContent, 'warning');
    }
  }

  async function performRecurringAction(action) {
    if (!state.currentRecurringEventId || state.recurringActionRunning) return;
    if (elements.recurringNextLink) elements.recurringNextLink.hidden = true;
    if (!confirmRecurringAction(action)) return;

    const path = recurringActionPath(action);
    if (!path) return;

    const mutatesGateway = action !== 'subscription_status';
    state.recurringActionRunning = true;
    setRecurringActionButtonsDisabled(true);
    elements.recurringActionStatus.textContent = action === 'subscription_status'
      ? 'Checking the subscription with Braintree…'
      : 'Sending this to Braintree…';

    try {
      const payload = await sendRecurringAction(action, path, mutatesGateway);
      renderRecurringActionResult(action, payload);
    } catch (error) {
      showRecurringActionError(error, mutatesGateway);
    } finally {
      state.recurringActionRunning = false;
      if (!state.freshPreviewRequired) setRecurringActionButtonsDisabled(false);
    }
  }

  Object.assign(runner, {
    recurringStartRequest,
    resetRecurringProof,
    renderRecurringResult,
    performRecurringAction,
  });
})();
