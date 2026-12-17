/*
 * The one-time payment result on the payment runner: turns the server's answer
 * into the inspector state, the status line, the next step and the proof panel,
 * for an approval, a planned decline or rejection, a bank-check stop, a plan
 * mismatch or a failure. A classic script loaded after state.js by
 * console/views/payments.hbs; payments/payment-attempt.js calls it once the
 * server has answered.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const {
    labels,
    selectedPaymentMethod,
    outcomeLabelFor,
    setFreshPreviewRequired,
    setInspectorState,
    setCheckoutStatus,
    setThreeDSecureStatus,
  } = runner;
  const { narration, expectedReturned } = runner;

  // Shows the decision, the bank check, the proof, the expected result and the narration.
  function renderResultEvidence(payload) {
    if (payload?.route) {
      runner.renderDecision(payload);
    }
    runner.renderBankCheckAnswer(payload);
    runner.renderVerification(payload);
    expectedReturned.render(payload);
    narration.render(payload.narration);

    runner.renderControlPanelLink(payload);
    runner.revealInspectorIfAbove();
  }

  // A planned decline or rejection that Braintree returned as expected is a success of the demo.
  function isExpectedFailure(payload) {
    return payload.demoOutcome?.matched === true &&
      ['processor_declined', 'gateway_rejected'].includes(payload.demoOutcome?.actual);
  }

  function approvedInspectorLabel(payload, expectedFailureObserved) {
    if (expectedFailureObserved) return 'As planned';
    return payload.transactionStatus === 'authorized' ? 'Authorised' : 'Paid';
  }

  function approvedMessage(payload, expectedFailureObserved) {
    if (expectedFailureObserved) {
      const actualOutcome = payload.demoOutcome?.actual;
      const resultMethod = payload.request?.paymentMethod || selectedPaymentMethod();
      return `${outcomeLabelFor(actualOutcome, resultMethod)} as planned. No payment was approved, and Braintree's answer matches the plan.`;
    }
    if (payload.transactionStatus === 'authorized') {
      return 'Authorised, not yet captured. Braintree confirmed the account and currency. Capture it in Activity when you are ready.';
    }
    return `${labels.paymentMethod[payload.request?.paymentMethod] || 'Payment'} confirmed. Braintree processed it on the account we planned.`;
  }

  // Braintree approved the payment, or it failed as planned. A record that could not
  // be saved is shown as a warning, so nobody retries a payment that went through.
  function renderApprovedResult(payload, auditWarning) {
    const expectedFailureObserved = isExpectedFailure(payload);
    if (auditWarning) {
      setFreshPreviewRequired(true);
      setInspectorState('Processed, not saved', 'preview');
      setCheckoutStatus(auditWarning, 'warning');
    } else {
      setInspectorState(approvedInspectorLabel(payload, expectedFailureObserved), 'verified');
      setCheckoutStatus(approvedMessage(payload, expectedFailureObserved), 'success');
    }
    if (expectedFailureObserved) {
      runner.renderFailedResultNextStep(payload);
    } else {
      runner.renderNextStep(payload);
    }
  }

  function isBankCheckStop(payload) {
    return payload.error?.code === 'THREE_D_SECURE_REQUIRED' ||
      payload.error?.code === 'THREE_D_SECURE_AUTHENTICATION_FAILED';
  }

  // The bank check stopped the payment before it was sent, so a retry is safe.
  function renderBankCheckStop(payload) {
    setFreshPreviewRequired(false);
    setThreeDSecureStatus('Bank check stopped the payment.', 'failed');
    setInspectorState('Bank check stopped', 'blocked');
    setCheckoutStatus(
      payload.error.message ||
        'The bank check stopped the payment. Nothing was sent, so it is safe to try again.',
      'blocked'
    );
    runner.renderBankCheckStoppedNextStep(payload);
  }

  function isRouteMismatch(payload) {
    return payload.error?.code === 'ROUTE_VERIFICATION_FAILED' ||
      payload.error?.code === 'PAYMENT_METHOD_VERIFICATION_FAILED' ||
      payload.error?.code === 'THREE_D_SECURE_VERIFICATION_FAILED';
  }

  // Braintree's account, method or bank-check details differ from the plan. Do not retry.
  function renderRouteMismatch(payload, auditWarning) {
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
  }

  // Braintree returned a different result from the plan. Offers Activity to check it.
  function renderUnexpectedOutcome(payload) {
    setFreshPreviewRequired(true);
    setInspectorState('Different from the plan', 'blocked');
    // The server sentence uses the same outcome labels as the rest of the runner.
    setCheckoutStatus(
      payload.error.message ||
        'Braintree returned a different result from the plan. Check the payment again before retrying.',
      payload.paymentApproved ? 'warning' : 'blocked'
    );
    const mismatchActivity = runner.activityHrefFor(payload);
    if (mismatchActivity) {
      runner.showNextStep({
        copy: 'Check this payment in Activity before you try again.',
        primary: { label: 'Open this payment in Activity', href: mismatchActivity },
      });
    }
  }

  // Any other failure. A result that Braintree may have processed, or a record
  // that was not saved, needs a Control Panel check before a retry.
  function renderFailure(payload, auditWarning, outcomeUncertain) {
    const failureMessage =
      payload.error?.message ||
      payload.braintreeResult?.message ||
      'The payment was not completed.';
    const failedBeforeGateway = payload.error?.code === 'AUDIT_PERSISTENCE_FAILED';
    const gatewayOutcomeRequiresReview =
      outcomeUncertain || payload.error?.code === 'BRAINTREE_REQUEST_FAILED';

    if (!auditWarning && !gatewayOutcomeRequiresReview) {
      setInspectorState('Not completed', 'blocked');
      setCheckoutStatus(failureMessage, 'blocked');
      return;
    }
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
  }

  function renderPaymentResult(payload, httpOk, outcomeUncertain = false) {
    renderResultEvidence(payload);
    const auditWarning = runner.auditWarningFor(payload);

    if (httpOk && payload.success) {
      renderApprovedResult(payload, auditWarning);
      return;
    }

    runner.resetNextStep();
    if (isBankCheckStop(payload)) {
      renderBankCheckStop(payload);
    } else if (isRouteMismatch(payload)) {
      renderRouteMismatch(payload, auditWarning);
    } else if (payload.error?.code === 'UNEXPECTED_DEMO_OUTCOME') {
      renderUnexpectedOutcome(payload);
    } else {
      renderFailure(payload, auditWarning, outcomeUncertain);
    }
  }

  Object.assign(runner, { renderPaymentResult });
})();
