/*
 * Builds one dispute card for the Disputes page: the summary, the status badge,
 * the action controls in reading order, and the link to the sale in Activity.
 * Used by cards-sync.js; loaded after actions.js.
 */
(() => {
  'use strict';

  const { saleTitles } = window.DisputesPage;
  const { node, readableDate, readableAmount, plainText } = window.DisputesPage.format;
  const { statusBadge } = window.DisputesPage.status;
  const { syncControls, syncEvidence } = window.DisputesPage.cardState;
  const { performAction } = window.DisputesPage.actions;

  // A short reference tells two sales with the same preset and minute apart.
  function shortSaleReference(transactionId) {
    const text = String(transactionId ?? '').trim();
    return text.length >= 4 ? text.slice(-4).toUpperCase() : null;
  }

  function buildCard(dispute) {
    const card = node('article', 'dispute-card');
    const isSample = dispute.sample === true;
    card.dataset.eventId = dispute.eventId;
    card.dataset.source = dispute.source || 'signed_webhook';
    // Sample disputes are never sent to the live status or action endpoints.
    card.dataset.linked = String(dispute.linked === true && !isSample);
    // Only a linked dispute can be actioned. The server refuses the rest, so their
    // cards get no action controls at all.
    const canAct = card.dataset.linked === 'true';

    // Stable per-dispute id, used to tie each control's accessible description to its card title.
    const cardKey = String(dispute.eventId).replace(/[^A-Za-z0-9_-]/g, '');
    const titleId = `dispute-title-${cardKey}`;
    const describedBy = (element) => element.setAttribute('aria-describedby', titleId);

    const summary = node('div', 'dispute-summary');
    const info = node('div');
    const reason = dispute.disputeReason || dispute.webhookKind;
    // Name the sale by its preset (for example "GBP chargeback dispute"), so two
    // cases at the same minute can still be told apart.
    const saleTitle = dispute.saleScenarioId && Object.hasOwn(saleTitles, dispute.saleScenarioId)
      ? saleTitles[dispute.saleScenarioId]
      : 'Sale made in this demo';
    let saleLine = dispute.linked ? saleTitle : 'Not linked to a sale';
    if (isSample) saleLine = 'Sample, not a real sale';
    const title = node('h3', '', reason ? plainText(reason) : 'Dispute');
    title.id = titleId;
    title.dataset.disputeTitle = '';
    const titleRow = node('div', 'dispute-title-row');
    titleRow.append(title);
    // One small tag marks a sample; the sentence in the card status says the rest.
    if (isSample) titleRow.append(node('span', 'dispute-sample-tag', 'Sample'));
    const saleRef = dispute.linked && !isSample ? shortSaleReference(dispute.transactionId) : null;
    const metaText = [readableDate(dispute.receivedAt), saleLine, saleRef ? `Sale ref ${saleRef}` : null]
      .filter(Boolean)
      .join(' · ');
    const meta = node('p', 'dispute-meta', metaText);
    meta.dataset.disputeMeta = '';
    info.append(titleRow, meta);
    const figures = node('div', 'dispute-figures');
    figures.append(
      node('p', 'numeric dispute-amount', readableAmount(dispute.amount, dispute.currency)),
      statusBadge(dispute.disputeStatus)
    );
    summary.append(info, figures);

    // A card without canAct gets no action controls at all: only the status sentence.
    const actions = node('div', 'dispute-actions');
    const status = node(
      'p',
      'action-status',
      isSample
        ? 'Sample only. It was made for this demo and does not exist in Braintree, so it cannot be checked or actioned.'
        : canAct
          ? 'Checking live Braintree dispute status…'
          : 'Not linked to a sale made in this demo, so it is read-only.'
    );
    status.dataset.actionStatus = '';
    // Not live: outcomes are announced by #dispute-action-status. Focusable so focus
    // has somewhere to land when the action control it was on is disabled.
    status.setAttribute('tabindex', '-1');
    // Only a linked real sale can be opened in Activity, and only once its id is known.
    const saleEventId = dispute.linked && !isSample ? dispute.saleEventId : null;
    // Reading and tab order: Accept dispute, Add text evidence, then Finalise evidence.
    const buttons = node('div', 'action-buttons');
    if (canAct) {
      const accept = node('button', 'secondary-button', 'Accept dispute');
      accept.type = 'button';
      accept.dataset.disputeAction = 'accept';
      accept.dataset.focusKey = 'accept';
      describedBy(accept);
      accept.addEventListener('click', () => performAction(card, 'accept'));
      buttons.append(accept);

      const evidence = node('details', 'dispute-evidence');
      // Shown by syncEvidence only where Braintree allows evidence.
      evidence.dataset.disputeEvidence = '';
      evidence.hidden = true;
      const evidenceToggle = node('summary', '', 'Add text evidence');
      evidenceToggle.dataset.focusKey = 'evidence-toggle';
      const evidenceId = `evidence-${cardKey}`;
      const evidenceForm = node('div', 'evidence-form');
      const evidenceLabel = node('label', '', 'Evidence text');
      evidenceLabel.htmlFor = evidenceId;
      const textarea = node('textarea');
      textarea.id = evidenceId;
      textarea.maxLength = 4000;
      textarea.placeholder = 'Describe the evidence in a sentence or two';
      textarea.dataset.evidenceInput = '';
      textarea.dataset.disputeAction = 'evidence';
      textarea.dataset.focusKey = 'evidence-text';
      describedBy(textarea);
      const submitEvidence = node('button', 'secondary-button', 'Submit evidence');
      submitEvidence.type = 'button';
      submitEvidence.dataset.disputeAction = 'evidence';
      submitEvidence.dataset.focusKey = 'submit-evidence';
      describedBy(submitEvidence);
      submitEvidence.addEventListener('click', () => performAction(card, 'evidence'));
      evidenceForm.append(evidenceLabel, textarea, submitEvidence);
      evidence.append(evidenceToggle, evidenceForm);
      buttons.append(evidence);

      const finalize = node('button', 'secondary-button', 'Finalise evidence');
      finalize.type = 'button';
      finalize.dataset.disputeAction = 'finalize';
      finalize.dataset.focusKey = 'finalize';
      describedBy(finalize);
      finalize.addEventListener('click', () => performAction(card, 'finalize'));
      buttons.append(finalize);
    }

    if (buttons.children.length > 0) actions.append(buttons);
    actions.append(status);

    if (saleEventId) {
      const saleLink = node('a', 'tertiary-link', 'Open this payment in Activity');
      saleLink.dataset.disputeSaleLink = '';
      saleLink.href = `/demo/log#event-${encodeURIComponent(saleEventId)}`;
      actions.append(saleLink);
    }

    card.append(summary, actions);
    syncControls(card);
    syncEvidence(card);
    return card;
  }

  window.DisputesPage.card = {
    buildCard,
  };
})();
