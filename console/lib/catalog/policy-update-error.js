'use strict';

// The error every routing-policy build, save and restore reports. `code` is what
// the route maps to a response. Used by policy-build.js, policy-refresh-check.js
// and policy-writer.js.

class PolicyUpdateError extends Error {
  constructor(message, { code = 'POLICY_UPDATE_FAILED', cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'PolicyUpdateError';
    this.code = code;
  }
}

module.exports = {
  PolicyUpdateError,
};
