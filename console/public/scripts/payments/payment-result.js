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

  function renderPaymentResult(payload, httpOk, outcomeUncertain = false) {
    if (payload?.route) {
      runner.renderDecision(payload);
    }
    runner.renderBankCheckAnswer(payload);
    runner.renderVerification(payload);
    expectedReturned.render(payload);
    narration.render(payload.narration);

    runner.renderControlPanelLink(payload);
    runner.revealInspectorIfAbove();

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
          : `${labels.paymentMethod[payload.request?.paymentMethod] || 'Payment'} confirmed. Braintree processed it on the account we planned.`;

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
        runner.renderFailedResultNextStep(payload);
      } else {
        runner.renderNextStep(payload);
      }
      return;
    }

    runner.resetNextStep();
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
      runner.renderBankCheckStoppedNextStep(payload);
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
      const mismatchActivity = runner.activityHrefFor(payload);
      if (mismatchActivity) {
        runner.showNextStep({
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

  Object.assign(runner, { renderPaymentResult });
})();
