/*
 * The card path of the payment runner on /demo/payments: Hosted Fields for the
 * card number, expiry and security code, the 3D Secure step that runs before a
 * card payment is sent, the bank-check answer, and the card form's submit. It
 * also creates the Braintree Data Collector that the card and PayPal set-ups
 * share. A classic script loaded by console/views/payments.hbs after the other
 * payments/ scripts (except payments/start.js, which wires submitCardPayment to
 * the form).
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  // The shared wording, loaded by console/head before this script.
  const MerchantLabels = window.MerchantLabels;
  const {
    elements,
    state,
    currentIntent,
    isPayPalSelected,
    isRecurringIntent,
    isSubscriptionModel,
    postJson,
    setCheckoutStatus,
    setInspectorState,
    setThreeDSecureStatus,
    setFreshPreviewRequired,
    setPaymentSetupAvailability,
    updateRunButtonLabel,
    hasPlansForSelectedCurrency,
    cardSubscriptionBlocked,
    cardSubscriptionMessage,
    isCatalogUnavailable,
    renderCatalogUnavailable,
    confirmAuthorizationRoute,
    readyBankCheckMessage,
    cardNumberPlaceholder,
    useThreeDSecureForCard,
    selectedThreeDSecureScenario,
    createThreeDSecureClientError,
    authenticationInsightOptions,
    showRegulationEnvironment,
    validatePaymentAttempt,
    beginPaymentProcessing,
    finishPaymentProcessing,
    handleClientPaymentError,
    submitTokenizedPayment,
  } = runner;

  // A set-up started for an earlier preview must not touch the page any more.
  function previewIsStale(generation) {
    return generation !== state.previewGeneration;
  }

  // A payment is current only while its preview is current and it is still running.
  function paymentStillCurrent(generation) {
    return generation === state.previewGeneration && Boolean(state.paymentRunning);
  }

  // The Data Collector comes from the same client as the payment. Returns null
  // when the script is unavailable, so the payment itself still works.
  async function createDataCollector(client) {
    if (!window.braintree?.dataCollector) return null;
    try {
      return await window.braintree.dataCollector.create({ client });
    } catch {
      return null;
    }
  }

  // Shows the server's answer on the bank check once it arrives.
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

  // Explains why card fields cannot be set up, before any request is sent.
  // Returns true when it did, so the caller stops.
  function reportCardSetupBlocked() {
    if (cardSubscriptionBlocked()) {
      setInspectorState('Not available on this account', 'blocked');
      setCheckoutStatus(cardSubscriptionMessage(), 'blocked');
      return true;
    }

    if (!window.braintree?.client || !window.braintree?.hostedFields) {
      setCheckoutStatus('The secure card fields could not load. Refresh the page and try again.', 'blocked');
      setInspectorState("Checkout didn't load", 'blocked');
      return true;
    }

    if (
      state.threeDSecurePolicy === 'required' &&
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
      return true;
    }

    return false;
  }

  // Asks the server for a client token for the routed account. Returns the
  // response data when it can be used, or null after showing why not.
  async function requestClientAuthorization(generation) {
    const tokenResponse = await postJson('/api/demo/client-token', currentIntent());
    if (previewIsStale(generation)) return null;

    if (isCatalogUnavailable(tokenResponse.data)) {
      renderCatalogUnavailable(tokenResponse.data);
      return null;
    }

    if (!tokenResponse.ok || !tokenResponse.data?.clientToken) {
      setCheckoutStatus(
        tokenResponse.data?.error?.message || 'Braintree did not accept this set-up. Check the Sandbox connection and try again.',
        'blocked'
      );
      setInspectorState('Could not start', 'blocked');
      return null;
    }

    return tokenResponse.data;
  }

  // Sets up Hosted Fields (and 3D Secure, when the account has a bank-check policy)
  // on the client for the routed account. Stale set-ups tear down their own parts.
  async function prepareHostedFields(routePayload, generation) {
    if (previewIsStale(generation) || !routePayload.route.matched || isPayPalSelected()) {
      return;
    }
    if (reportCardSetupBlocked()) return;

    const authorization = await requestClientAuthorization(generation);
    if (!authorization) return;
    if (!confirmAuthorizationRoute(routePayload, authorization)) return;

    state.routedMerchantAccountId = routePayload.route.account?.merchantAccountId || null;
    await startCardFields(authorization.clientToken, generation);
  }

  // Creates the Data Collector and keeps it on state. Returns false when the
  // set-up went stale, after tearing the collector down.
  async function attachDataCollector(client, generation) {
    const collector = await createDataCollector(client);
    if (previewIsStale(generation)) {
      await collector?.teardown?.();
      return false;
    }
    state.dataCollectorInstance = collector;
    return true;
  }

  // Marks the optional bank check as off, so the card can still be paid without it.
  function switchOffOptionalBankCheck() {
    state.optionalBankCheckOff = true;
    setThreeDSecureStatus(
      'The optional bank check is unavailable. You can still pay without it.',
      'unavailable'
    );
  }

  // Creates the 3D Secure component when the account has a bank-check policy.
  // A required check that cannot start stops the set-up; an optional one is switched off.
  async function createThreeDSecureForCard(client) {
    if (state.threeDSecurePolicy && window.braintree?.threeDSecure) {
      try {
        return await window.braintree.threeDSecure.create({ client, version: 2 });
      } catch {
        if (state.threeDSecurePolicy === 'required') {
          const setupError = new Error(
            'The required 3D Secure component could not be initialized.'
          );
          setupError.threeDSecureSetupFailure = true;
          throw setupError;
        }
        switchOffOptionalBankCheck();
      }
    } else if (state.threeDSecurePolicy === 'optional') {
      switchOffOptionalBankCheck();
    }
    return null;
  }

  // Creates the card fields on the client, with the styles and containers the page expects.
  async function createHostedFields(client) {
    return window.braintree.hostedFields.create({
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
  }

  // Creates the client, Data Collector, 3D Secure and Hosted Fields in turn. A set-up
  // that goes stale part-way tears down what it already made; a failure is reported.
  async function startCardFields(clientToken, generation) {
    let pendingHostedFields = null;
    let pendingThreeDSecure = null;
    try {
      const client = await window.braintree.client.create({
        authorization: clientToken,
      });
      if (previewIsStale(generation)) return;

      if (!(await attachDataCollector(client, generation))) return;

      pendingThreeDSecure = await createThreeDSecureForCard(client);
      if (previewIsStale(generation)) {
        await pendingThreeDSecure?.teardown?.();
        return;
      }

      pendingHostedFields = await createHostedFields(client);
      if (previewIsStale(generation)) {
        await pendingHostedFields.teardown();
        await pendingThreeDSecure?.teardown?.();
        return;
      }

      state.hostedFieldsInstance = pendingHostedFields;
      state.threeDSecureInstance = pendingThreeDSecure;
      pendingHostedFields = null;
      pendingThreeDSecure = null;
      showCardFieldsReady();
    } catch (error) {
      await teardownPartialInstance(pendingHostedFields);
      await teardownPartialInstance(pendingThreeDSecure);
      setPaymentSetupAvailability(false);
      showCardSetupFailure(error);
    }
  }

  // A partially initialized Hosted Fields or 3D Secure instance can already be gone,
  // so a failed teardown is ignored.
  async function teardownPartialInstance(instance) {
    try {
      await instance?.teardown?.();
    } catch {
      // Nothing to release.
    }
  }

  // Tells the customer the card fields are ready, and what happens to the card next.
  function showCardFieldsReady() {
    setFreshPreviewRequired(false);
    updateRunButtonLabel();
    setPaymentSetupAvailability(true);
    if (state.threeDSecureInstance) {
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
  }

  // Explains a failed card set-up. A required bank check that could not start blocks the payment.
  function showCardSetupFailure(error) {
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
      return;
    }
    setCheckoutStatus('The card fields could not start. Check the payment again, then retry.', 'blocked');
    setInspectorState('Could not start', 'blocked');
  }

  // Refuses a bank check when the card or the 3D Secure component is not ready for one.
  function requireBankCheckInput(paymentMethod) {
    if (!state.threeDSecureInstance) {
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
  }

  // Tells the customer that the bank check is running.
  function showBankCheckInProgress() {
    setThreeDSecureStatus('Checking with the customer\'s bank…', 'authenticating');
    setCheckoutStatus(
      'Checking the card with the bank. If the bank asks the customer to confirm, follow the Sandbox page.'
    );
  }

  // Runs Braintree's bank check on the tokenized card. A cancelled or unfinished check is a client error.
  async function runBankCheck(paymentMethod, submittedIntent) {
    try {
      return await state.threeDSecureInstance.verifyCard({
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
  }

  // The bank check must return a card nonce to pay with.
  function requireUpgradedNonce(verification) {
    if (typeof verification?.nonce !== 'string' || verification.nonce.trim() === '') {
      throw createThreeDSecureClientError(
        'The bank check did not return a card to pay with. No payment was sent.'
      );
    }
  }

  // Rejects a bank-check answer that contradicts the selected scenario or the account's policy.
  function requireBankCheckOutcome(verification) {
    const explicitFailedScenario = selectedThreeDSecureScenario() === 'failed';
    if (explicitFailedScenario && verification.liabilityShifted === true) {
      throw createThreeDSecureClientError(
        'The bank check passed, but you selected Fails. Use the failure test card shown above, then try again. No payment was sent.'
      );
    }
    if (
      (state.threeDSecurePolicy === 'required' || explicitFailedScenario) &&
      verification.liabilityShifted !== true
    ) {
      throw createThreeDSecureClientError(
        explicitFailedScenario
          ? 'The bank check failed, as selected. No payment was sent.'
          : 'The bank check did not move liability for fraud chargebacks to the bank, which this account requires. No payment was sent.'
      );
    }
  }

  // Braintree's answer to the browser. renderBankCheckAnswer shows the server's answer once it arrives.
  function recordBankCheckAnswer(verification) {
    state.bankCheckLiabilityShifted = verification.liabilityShifted === true;
    setThreeDSecureStatus(
      state.bankCheckLiabilityShifted ? 'Bank check passed.' : 'Bank check finished. Sending the payment…',
      state.bankCheckLiabilityShifted ? 'authenticated' : 'ready'
    );
  }

  // The bank check for a card payment. Returns the nonce that Braintree's 3D Secure
  // step issues, the only nonce that may be submitted after it.
  async function verifyCardWithThreeDSecure(
    paymentMethod,
    submittedIntent,
    generation
  ) {
    if (!paymentStillCurrent(generation)) {
      throw createThreeDSecureClientError(
        'This card was secured for an earlier check. No payment was sent. Check the payment again.'
      );
    }
    state.bankCheckLiabilityShifted = false;
    if (!useThreeDSecureForCard()) return paymentMethod.nonce;

    requireBankCheckInput(paymentMethod);
    showBankCheckInProgress();
    const verification = await runBankCheck(paymentMethod, submittedIntent);

    if (!paymentStillCurrent(generation)) {
      throw createThreeDSecureClientError(
        'The bank check belongs to an earlier payment. No payment was sent.'
      );
    }
    requireUpgradedNonce(verification);
    requireBankCheckOutcome(verification);
    recordBankCheckAnswer(verification);
    return verification.nonce;
  }

  // The card form's submit: tokenize the card, run the bank check, then send the payment.
  async function submitCardPayment(event) {
    event.preventDefault();

    if (!validatePaymentAttempt()) return;
    if (isPayPalSelected()) {
      setCheckoutStatus('Use the PayPal button to approve this payment.', 'blocked');
      return;
    }

    if (!elements.form.reportValidity() || !state.hostedFieldsInstance || state.paymentRunning) {
      if (!state.hostedFieldsInstance) {
        setCheckoutStatus('Wait for the secure card fields and complete the card details.', 'blocked');
      }
      return;
    }

    const submittedIntent = currentIntent();
    beginPaymentProcessing(submittedIntent, 'card');
    const attemptGeneration = state.previewGeneration;

    try {
      const paymentMethod = await state.hostedFieldsInstance.tokenize(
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
      if (state.paymentRunning) finishPaymentProcessing();
    }
  }

  Object.assign(runner, {
    createDataCollector,
    prepareHostedFields,
    renderBankCheckAnswer,
    submitCardPayment,
  });
})();
