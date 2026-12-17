'use strict';

// Plain summaries of a Braintree dispute and the action state the Disputes page
// shows. Only the fields the console needs leave this module. Used by the
// disputes authority, actions, check, discovery and service modules.

const { normalizeStatus } = require('../http');

const OPEN_STATUS = 'open';

function currencyCodeOrNull(value) {
  const currency = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(currency) ? currency : null;
}

function disputeFrom(value) {
  if (value?.dispute && typeof value.dispute === 'object') return value.dispute;
  return value && typeof value === 'object' ? value : null;
}

function transactionDetailsFrom(dispute) {
  if (dispute?.transactionDetails && typeof dispute.transactionDetails === 'object') {
    return dispute.transactionDetails;
  }
  if (dispute?.transaction && typeof dispute.transaction === 'object') {
    return dispute.transaction;
  }
  return null;
}

function safeDisputeSummary(dispute) {
  const transaction = transactionDetailsFrom(dispute);
  return {
    id: typeof dispute?.id === 'string' ? dispute.id : null,
    status: normalizeStatus(dispute?.status) || null,
    kind: typeof dispute?.kind === 'string' ? dispute.kind : null,
    reason: typeof dispute?.reason === 'string'
      ? dispute.reason
      : typeof dispute?.reasonCode === 'string'
        ? dispute.reasonCode
        : null,
    amountDisputed:
      typeof dispute?.amountDisputed === 'string' || typeof dispute?.amountDisputed === 'number'
        ? String(dispute.amountDisputed)
        : null,
    currency: typeof dispute?.currencyIsoCode === 'string'
      ? dispute.currencyIsoCode
      : null,
    merchantAccountId: typeof dispute?.merchantAccountId === 'string'
      ? dispute.merchantAccountId
      : typeof transaction?.merchantAccountId === 'string'
        ? transaction.merchantAccountId
        : null,
    transactionId: typeof transaction?.id === 'string' ? transaction.id : null,
    receivedDate: typeof dispute?.receivedDate === 'string' ? dispute.receivedDate : null,
    replyByDate: typeof dispute?.replyByDate === 'string' ? dispute.replyByDate : null,
  };
}

// Finalising sends evidence to the bank, so it needs text evidence that this
// app submitted for the dispute (`evidenceSubmitted`). Braintree's own record
// of evidence is not read here; the local audit trail is the gate.
function actionState(dispute, { evidenceSubmitted = false } = {}) {
  const status = normalizeStatus(dispute?.status);
  const open = status === OPEN_STATUS;
  const unavailableReason = open
    ? null
    : 'Only open disputes can be accepted, receive evidence, or be finalised.';
  const finalizeReason = !open
    ? unavailableReason
    : evidenceSubmitted === true
      ? null
      : 'Add text evidence to this dispute before finalising it.';
  return {
    status,
    evidenceSubmitted: evidenceSubmitted === true,
    accept: { allowed: open, reason: unavailableReason },
    evidence: { allowed: open, reason: unavailableReason },
    finalize: { allowed: open && evidenceSubmitted === true, reason: finalizeReason },
  };
}

module.exports = {
  actionState,
  disputeFrom,
  currencyCodeOrNull,
  safeDisputeSummary,
};
