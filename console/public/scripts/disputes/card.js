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

  // Names the sale by its preset (for example "GBP chargeback dispute"), so two
  // cases at the same minute can still be told apart.
  function saleLineFor(dispute, isSample) {
    if (isSample) return 'Sample, not a real sale';
    if (!dispute.linked) return 'Not linked to a sale';
    return dispute.saleScenarioId && Object.hasOwn(saleTitles, dispute.saleScenarioId)
      ? saleTitles[dispute.saleScenarioId]
      : 'Sale made in this demo';
  }

  // Ties a control's accessible description to the card's title.
  function describeByTitle(element, titleId) {
    element.setAttribute('aria-describedby', titleId);
  }

  function buildSummary(dispute, { isSample, titleId }) {
    const reason = dispute.disputeReason || dispute.webhookKind;
    const title = node('h3', '', reason ? plainText(reason) : 'Dispute');
    title.id = titleId;
    title.dataset.disputeTitle = '';
    const titleRow = node('div', 'dispute-title-row');
    titleRow.append(title);
    // One small tag marks a sample; the sentence in the card status says the rest.
    if (isSample) titleRow.append(node('span', 'dispute-sample-tag', 'Sample'));

    const saleRef = dispute.linked && !isSample ? shortSaleReference(dispute.transactionId) : null;
    const metaText = [readableDate(dispute.receivedAt), saleLineFor(dispute, isSample), saleRef ? `Sale ref ${saleRef}` : null]
      .filter(Boolean)
      .join(' · ');
    const meta = node('p', 'dispute-meta', metaText);
    meta.dataset.disputeMeta = '';
    const info = node('div');
    info.append(titleRow, meta);

    const figures = node('div', 'dispute-figures');
    figures.append(
      node('p', 'numeric dispute-amount', readableAmount(dispute.amount, dispute.currency)),
      statusBadge(dispute.disputeStatus)
    );
    const summary = node('div', 'dispute-summary');
    summary.append(info, figures);
    return summary;
  }

  function statusSentence(isSample, canAct) {
    if (isSample) {
      return 'Sample only. It was made for this demo and does not exist in Braintree, so it cannot be checked or actioned.';
    }
    if (canAct) return 'Checking live Braintree dispute status…';
    return 'Not linked to a sale made in this demo, so it is read-only.';
  }

  // The card's one status sentence. It is not live: outcomes are announced by
  // #dispute-action-status. Focusable so focus has somewhere to land when the
  // action control it was on is disabled.
  function buildStatusLine({ isSample, canAct }) {
    const status = node('p', 'action-status', statusSentence(isSample, canAct));
    status.dataset.actionStatus = '';
    status.setAttribute('tabindex', '-1');
    return status;
  }

  // A button that runs the card's action when clicked.
  function actionButton(card, { label, action, focusKey, titleId }) {
    const button = node('button', 'secondary-button', label);
    button.type = 'button';
    button.dataset.disputeAction = action;
    button.dataset.focusKey = focusKey;
    describeByTitle(button, titleId);
    button.addEventListener('click', () => performAction(card, action));
    return button;
  }

  function buildEvidenceForm(card, { cardKey, titleId }) {
    const evidenceId = `evidence-${cardKey}`;
    const evidenceLabel = node('label', '', 'Evidence text');
    evidenceLabel.htmlFor = evidenceId;
    const textarea = node('textarea');
    textarea.id = evidenceId;
    textarea.maxLength = 4000;
    textarea.placeholder = 'Describe the evidence in a sentence or two';
    textarea.dataset.evidenceInput = '';
    textarea.dataset.disputeAction = 'evidence';
    textarea.dataset.focusKey = 'evidence-text';
    describeByTitle(textarea, titleId);
    const submit = actionButton(card, { label: 'Submit evidence', action: 'evidence', focusKey: 'submit-evidence', titleId });
    const form = node('div', 'evidence-form');
    form.append(evidenceLabel, textarea, submit);
    return form;
  }

  // The evidence disclosure. Shown by syncEvidence only where Braintree allows evidence.
  function buildEvidenceDisclosure(card, { cardKey, titleId }) {
    const evidence = node('details', 'dispute-evidence');
    evidence.dataset.disputeEvidence = '';
    evidence.hidden = true;
    const evidenceToggle = node('summary', '', 'Add text evidence');
    evidenceToggle.dataset.focusKey = 'evidence-toggle';
    evidence.append(evidenceToggle, buildEvidenceForm(card, { cardKey, titleId }));
    return evidence;
  }

  // Reading and tab order: Accept dispute, Add text evidence, then Finalise evidence.
  function buildActionButtons(card, { canAct, cardKey, titleId }) {
    const buttons = node('div', 'action-buttons');
    if (!canAct) return buttons;
    const accept = actionButton(card, { label: 'Accept dispute', action: 'accept', focusKey: 'accept', titleId });
    const evidence = buildEvidenceDisclosure(card, { cardKey, titleId });
    const finalize = actionButton(card, { label: 'Finalise evidence', action: 'finalize', focusKey: 'finalize', titleId });
    buttons.append(accept);
    buttons.append(evidence);
    buttons.append(finalize);
    return buttons;
  }

  function buildSaleLink(saleEventId) {
    const saleLink = node('a', 'tertiary-link', 'Open this payment in Activity');
    saleLink.dataset.disputeSaleLink = '';
    saleLink.href = `/demo/log#event-${encodeURIComponent(saleEventId)}`;
    return saleLink;
  }

  function buildActions(card, dispute, parts) {
    const actions = node('div', 'dispute-actions');
    // A card without canAct gets no action controls at all: only the status sentence.
    const buttons = buildActionButtons(card, parts);
    if (buttons.children.length > 0) actions.append(buttons);
    actions.append(buildStatusLine(parts));
    // Only a linked real sale can be opened in Activity, and only once its id is known.
    const saleEventId = dispute.linked && !parts.isSample ? dispute.saleEventId : null;
    if (saleEventId) actions.append(buildSaleLink(saleEventId));
    return actions;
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
    const parts = { isSample, canAct, cardKey, titleId: `dispute-title-${cardKey}` };

    card.append(buildSummary(dispute, parts), buildActions(card, dispute, parts));
    syncControls(card);
    syncEvidence(card);
    return card;
  }

  window.DisputesPage.card = {
    buildCard,
  };
})();
