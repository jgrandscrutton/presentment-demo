'use strict';

const { redact } = require('./inspector/redact');

class ApiProblem extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'ApiProblem';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function normalizeStatus(value) {
  return typeof value === 'string'
    ? value.trim().toLowerCase().replace(/[ -]+/g, '_')
    : '';
}

function availableAccount(service, merchantAccountId) {
  let account;
  if (typeof service.getMerchantAccountById === 'function') {
    account = service.getMerchantAccountById(merchantAccountId);
  } else if (typeof service.getMerchantAccounts === 'function') {
    account = service.getMerchantAccounts().find(
      (candidate) => candidate.merchantAccountId === merchantAccountId
    );
  }
  return account?.status === 'active' ? account : null;
}

// Writes the public problem body `{ success:false, error:{code,message}, ...details }`.
// `error` is either an ApiProblem or any other thrown value. When `fallback`
// (an `{status, code, message, details}` descriptor) is given, non-ApiProblem
// errors are reported with it instead. `redact` runs the whole body through
// the inspector redactor. Only res.status().json() is called.
function sendProblem(res, error, { redact: shouldRedact = false, fallback = null } = {}) {
  let problem = error;
  if (!(error instanceof ApiProblem) && fallback) {
    problem = new ApiProblem(fallback.status, fallback.code, fallback.message, fallback.details);
  }
  // technicalDetail (raw IDs and gateway text) travels inside `error`, where
  // only the Technical view reads it; the Business view shows `message`.
  const { technicalDetail, ...details } = problem.details || {};
  const body = {
    success: false,
    error: {
      code: problem.code,
      message: problem.message,
      ...(typeof technicalDetail === 'string' && technicalDetail !== '' ? { technicalDetail } : {}),
    },
    ...details,
  };
  return res.status(problem.status).json(shouldRedact ? redact(body) : body);
}

// Webhook receiver shape: `{ success:false, code, error:'<message string>' }`.
function sendWebhookProblem(res, status, code, message) {
  return res.status(status).json({ success: false, code, error: message });
}

module.exports = {
  ApiProblem,
  availableAccount,
  normalizeStatus,
  sendProblem,
  sendWebhookProblem,
};
