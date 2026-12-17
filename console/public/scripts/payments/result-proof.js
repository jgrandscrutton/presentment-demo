/*
 * The proof panel beside the payment runner: the verification card that says
 * whether Braintree returned the plan, the next-step links after a result, and
 * the Control Panel link. A classic script loaded after state.js by
 * console/views/payments.hbs; the results are rendered by payments/payment-result.js
 * and payments/recurring.js.
 */
(() => {
  'use strict';

  const runner = window.MerchantDemo.paymentRunner;
  const { elements, labels, selectedPaymentMethod, outcomeLabelFor } = runner;
  const { narration, expectedReturned } = runner;
  const settledStatuses = ['settled', 'settling', 'submitted_for_settlement'];

  // Shown in the next-step box when a result has no follow-up action.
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
    return elements.form?.dataset?.homeHref || '/demo/payments';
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

  // After an approved payment, point to the matching next action. Capture and
  // refund use the log's own actions; a dispute sale points to Disputes.
  function renderNextStep(payload) {
    const activityHref = activityHrefFor(payload) || '/demo/log';
    const status = String(payload?.transactionStatus || '').toLowerCase();

    if (runner.disputePresetIds().has(payload?.request?.scenarioId)) {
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

  // Whether the answer matched the plan on every check, and how the card should read.
  function verificationOutcome(payload) {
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
    const threeDSecure = payload.threeDSecureVerification;
    const vaultSetupVerified = Boolean(
      passed && threeDSecure?.evidenceScope === 'vault_setup' && threeDSecure?.performed === true
    );
    const matchedNotApproved = Boolean(passed && payload.paymentApproved === false && !vaultSetupVerified);
    return { resultMismatch, passed, vaultSetupVerified, matchedNotApproved };
  }

  // The card's colour and icon: a pass, a matched decline (neutral) or a mismatch.
  function showVerificationCard({ passed, matchedNotApproved }) {
    elements.verificationCard.hidden = false;
    elements.verificationCard.classList.toggle('is-failed', !passed);
    elements.verificationCard.classList.toggle('is-neutral', matchedNotApproved);
    elements.verificationCard.classList.toggle('status--passed', passed && !matchedNotApproved);
    elements.verificationCard.classList.toggle('status--failed', !passed);
    if (elements.proofPlaceholder) elements.proofPlaceholder.hidden = true;
    elements.verificationIcon.textContent = !passed ? '✕' : matchedNotApproved ? '•' : '✓';
  }

  function verificationTitle(payload, outcome) {
    const declinedVerb = payload.demoOutcome?.actual === 'gateway_rejected' ? 'rejected' : 'declined';
    if (outcome.resultMismatch) return 'Different from the plan';
    if (!outcome.passed) return "Mismatch: Braintree's answer differs from the plan";
    if (outcome.vaultSetupVerified) return 'Confirmed: the card was saved as planned';
    if (outcome.matchedNotApproved) return `Matched the plan: Braintree ${declinedVerb} this as planned.`;
    return 'Confirmed: Braintree processed this as planned';
  }

  function verificationCopy(payload, outcome) {
    if (outcome.resultMismatch) return mismatchCopy(payload);
    if (!outcome.passed) {
      return 'Do not retry. The table below shows which values differ. Check the payment in Activity, then check the Braintree Sandbox Control Panel before you try again.';
    }

    const verifiedMethod = payload.paymentMethodVerification?.actualPaymentMethod || payload.request?.paymentMethod;
    const verifiedMethodLabel = labels.paymentMethod[verifiedMethod] || 'payment';
    if (outcome.vaultSetupVerified) {
      return `Braintree returned the planned account, ${verifiedMethodLabel} and currency. The bank check covers saving the card as a recurring mandate, not this transaction.`;
    }
    const threeDSecure = payload.threeDSecureVerification;
    const transactionAuthenticationDisclaimed =
      threeDSecure?.evidenceScope === 'vault_setup' || threeDSecure?.transactionAuthenticated === false;
    if (transactionAuthenticationDisclaimed) {
      return 'Braintree returned the planned account, payment method and currency. No transaction-level 3D Secure authentication was recorded.';
    }
    return `Braintree returned the ${verifiedMethodLabel} payment on the planned merchant account and currency. The table below shows each check.`;
  }

  function renderVerification(payload) {
    if (!payload?.verification) return;

    const outcome = verificationOutcome(payload);
    showVerificationCard(outcome);
    elements.verificationTitle.textContent = verificationTitle(payload, outcome);
    elements.verificationCopy.textContent = verificationCopy(payload, outcome);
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

  // Clears the proof panel before a new check or result: the narration, the table,
  // the verification card, the next step and the recurring record.
  function resetTransactionProof() {
    narration.reset();
    elements.verificationCard.hidden = true;
    elements.verificationCard.classList.remove('is-failed', 'is-neutral', 'status--passed', 'status--failed');
    if (elements.proofPlaceholder) elements.proofPlaceholder.hidden = false;
    elements.controlPanelLink.hidden = true;
    elements.controlPanelLink.removeAttribute('href');
    expectedReturned.reset();
    resetNextStep();
    runner.resetRecurringProof();
  }

  Object.assign(runner, {
    resetNextStep,
    revealInspectorIfAbove,
    homeRunHref,
    activityHrefFor,
    showNextStep,
    renderNextStep,
    renderFailedResultNextStep,
    renderBankCheckStoppedNextStep,
    renderVerification,
    renderControlPanelLink,
    resetTransactionProof,
  });
})();
