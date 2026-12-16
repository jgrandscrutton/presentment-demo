'use strict';

// Writes the local audit event for a gateway call that has already happened.
// Used by the payment, recurring, transaction and dispute domain modules. A
// failed local write must not hide the gateway result, so it is logged by name
// and reported as `audit.persisted: false` with the caller's warning.

function recordAuditEvent(logger, label, write, warning) {
  try {
    return { auditEventId: write().id, audit: { persisted: true } };
  } catch (error) {
    logger.error(label, error?.name ?? 'Error');
    return { auditEventId: null, audit: { persisted: false, warning } };
  }
}

module.exports = {
  recordAuditEvent,
};
