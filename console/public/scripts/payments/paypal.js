/*
 * The PayPal set-up on the payment runner: the Braintree PayPal component, the
 * PayPal Sandbox SDK it loads, the PayPal and Pay Later buttons, and the Pay
 * Later message. One-time checkout and the saved-PayPal (Vault) recurring flow
 * share it. A classic script loaded after state.js by console/views/payments.hbs.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    elements,
    state,
    currentIntent,
    isRecurringIntent,
    isPayPalSelected,
    paypalBuyerCountry,
    outcomeLabelFor,
    setInspectorState,
    setCheckoutStatus,
    postJson,
    setFreshPreviewRequired,
  } = runner;
  const { paymentMethodPayPalId } = runner.constants;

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

  // An optional funding source (Pay Later) that cannot render is hidden quietly.
  function hideOptionalPayPalSource(container) {
    if (!container) return;
    container.replaceChildren();
    container.hidden = true;
  }

  async function teardownPayPal() {
    const entries = state.paypalButtonInstances;
    const instance = state.paypalCheckoutInstance;
    state.paypalButtonInstances = [];
    state.paypalMessagesToken += 1;
    state.paypalCurrentSetup = null;
    state.paypalCheckoutInstance = null;
    state.paypalSdkConfigurationKey = null;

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

  function paypalIntentForCurrentMode() {
    return state.transactionMode === 'authorize_only'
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
    const cached = state.paypalSdkCache.get(configuration.key);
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
    state.paypalSdkCache.set(configuration.key, {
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
      if (!runner.validatePaymentAttempt()) {
        throw new Error('This payment is not ready to start.');
      }
      if (
        generation !== state.previewGeneration ||
        state.paymentRunning ||
        !isPayPalSelected()
      ) {
        throw new Error('This PayPal setup is no longer current. Check the payment again.');
      }
      submittedIntent = currentIntent();
      runner.beginPaymentProcessing(submittedIntent, paymentMethodPayPalId, {
        invalidatePreview: false,
      });
    }

    const callbacks = {
      onApprove: async (data) => {
        if (
          generation !== state.previewGeneration ||
          state.paypalSdkConfigurationKey !== configuration.key ||
          !submittedIntent
        ) {
          runner.finishPaymentProcessing();
          setCheckoutStatus(
            'That PayPal approval belongs to an earlier check, so nothing was sent. Check the payment again.',
            'blocked'
          );
          return;
        }

        try {
          const paymentMethod = await paypalCheckoutInstance.tokenizePayment(data);
          await runner.submitTokenizedPayment(
            paymentMethod.nonce,
            paymentMethodPayPalId,
            submittedIntent,
            { paymentAlreadyRunning: true }
          );
        } catch (error) {
          runner.handleClientPaymentError(error, submittedIntent, false);
          runner.finishPaymentProcessing();
        }
      },
      onCancel: () => {
        runner.finishPaymentProcessing();
        setInspectorState('Ready to pay', 'ready');
        setCheckoutStatus('PayPal was closed before approval. No payment was sent.', 'neutral');
        runner.showNextStep({
          copy: 'Nothing was sent. You can approve PayPal again on this page.',
          primary: { label: 'Run the approved purchase', href: runner.homeRunHref() },
        });
      },
      onError: (error) => {
        runner.handleClientPaymentError(error, submittedIntent || currentIntent(), false);
        runner.finishPaymentProcessing();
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

  // The Pay Later message sits under the buttons on one-time checkout, with the
  // amount on the page. PayPal draws the copy. Every amount gets a fresh slot in
  // the container, so no earlier PayPal node is ever reused. This SDK's Messages
  // instance has no close(), so a superseded slot is simply removed. The container
  // is shown only when this render produced content, and only the newest render
  // may show or hide it.
  async function renderPayPalMessages() {
    const token = (state.paypalMessagesToken += 1);

    const container = elements.paypalMessages;
    if (!container) return;
    container.replaceChildren();
    container.hidden = true;

    const amount = String(elements.amount?.value || '').trim();
    const messagesAvailable =
      state.paypalCurrentSetup?.flow === 'checkout' &&
      state.paypalCurrentSetup.payLater &&
      typeof state.paypalCurrentSetup.paypal.Messages === 'function' &&
      /^\d+(\.\d+)?$/.test(amount) &&
      Number(amount) > 0;
    if (!messagesAvailable || !isPayPalSelected()) return;

    const slot = document.createElement('div');
    slot.id = `paypal-messages-${token}`;
    container.append(slot);
    try {
      const messages = state.paypalCurrentSetup.paypal.Messages({ amount });
      await messages.render(`#${slot.id}`);
      if (token !== state.paypalMessagesToken || !isPayPalSelected()) {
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
      if (token === state.paypalMessagesToken) {
        slot.remove();
        container.hidden = true;
      }
    }
  }

  async function preparePayPal(routePayload, generation) {
    if (
      generation !== state.previewGeneration ||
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
    if (generation !== state.previewGeneration) return;

    if (runner.isCatalogUnavailable(tokenResponse.data)) {
      runner.renderCatalogUnavailable(tokenResponse.data);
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

    if (!runner.confirmAuthorizationRoute(routePayload, tokenResponse.data)) return;

    // This setup's own buttons. A stale setup closes only these, never a newer one's.
    const rendered = [];
    try {
      const client = await window.braintree.client.create({
        authorization: tokenResponse.data.clientToken,
      });
      if (generation !== state.previewGeneration) return;

      const collector = await runner.createDataCollector(client);
      if (generation !== state.previewGeneration) {
        await collector?.teardown?.();
        return;
      }
      state.dataCollectorInstance = collector;

      const instance = await window.braintree.paypalCheckout.create({ client });
      if (generation !== state.previewGeneration) {
        await instance.teardown();
        return;
      }

      state.paypalCheckoutInstance = instance;
      const configuration = paypalConfiguration(routePayload, {
        buyerCountry: paypalBuyerCountry(),
      });
      state.paypalSdkConfigurationKey = configuration.key;
      const paypal = await loadPayPalSdk(state.paypalCheckoutInstance, configuration);
      if (
        generation !== state.previewGeneration ||
        state.paypalSdkConfigurationKey !== configuration.key ||
        !isPayPalSelected()
      ) {
        await instance.teardown();
        return;
      }

      // Registered before any render, so a teardown can always close what rendered.
      state.paypalButtonInstances = rendered;
      const entries = buildPayPalButtons(paypal, state.paypalCheckoutInstance, generation, configuration);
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
        if (generation !== state.previewGeneration || !isPayPalSelected()) {
          await closePayPalEntries(rendered);
          return;
        }
      }

      // The message only means something beside a Pay Later button, so it needs one.
      state.paypalCurrentSetup = {
        paypal,
        flow: configuration.flow,
        payLater: rendered.some((entry) => entry.optional),
      };
      setFreshPreviewRequired(false);
      runner.setPaymentSetupAvailability(true);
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
      if (generation !== state.previewGeneration) {
        await closePayPalEntries(rendered);
        return;
      }
      await teardownPayPal();
      runner.setPaymentSetupAvailability(false);
      setCheckoutStatus(
        error?.message || 'The PayPal Sandbox button could not start.',
        'blocked'
      );
      setInspectorState('Could not start', 'blocked');
    }
  }

  Object.assign(runner, {
    teardownPayPal,
    renderPayPalMessages,
    preparePayPal,
  });
})();
