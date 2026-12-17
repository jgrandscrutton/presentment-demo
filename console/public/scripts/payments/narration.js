/*
 * "How this payment ran": the numbered steps the server's narration payload
 * fills in beside the payment runner. state.js reads the two functions from
 * window.MerchantDemo.narration. It does nothing until called. A classic script
 * loaded before the other runner scripts by console/views/payments.hbs.
 */
(() => {
  'use strict';

  const demo = window.MerchantDemo;
  const narrationPanel = document.querySelector('#payment-narration');
  const narrationSteps = document.querySelector('#narration-steps');

  // "How this payment ran" is shown only for the run on screen.
  function resetNarration() {
    if (narrationSteps) narrationSteps.replaceChildren();
    if (narrationPanel) narrationPanel.hidden = true;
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
    if (!narrationPanel || !narrationSteps) return;
    const steps = Array.isArray(narration?.steps)
      ? narration.steps.filter((step) => step && typeof step.business === 'string' && step.business !== '')
      : [];
    narrationSteps.replaceChildren(
      ...steps.map((step, index) => buildNarrationStep(step, index + 1))
    );
    narrationPanel.hidden = steps.length === 0;
  }

  demo.narration = Object.freeze({ reset: resetNarration, render: renderNarration });
})();
