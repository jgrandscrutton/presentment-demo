'use strict';

// Reads the routing-policy file for the connected gateway (data/runtime/policies,
// one JSON file per gateway merchant ID) and reports, rather than throws, when it
// cannot be used. Used by ./service.js, ./policy-writer.js, ./policy-build.js,
// ./policy-files.js and ./policy-overlay.js.

const fs = require('node:fs/promises');
const path = require('node:path');
const { deepFreeze } = require('./copies');
const { SAFE_IDENTIFIER_PATTERN } = require('../values');
const { POLICIES_DIRECTORY } = require('../../paths');

const DEFAULT_POLICIES_DIRECTORY = POLICIES_DIRECTORY;

function warning(code, message) {
  return Object.freeze({ code, message });
}

function safePolicyFilename(merchantId) {
  if (typeof merchantId !== 'string' || !SAFE_IDENTIFIER_PATTERN.test(merchantId)) {
    throw new TypeError('The configured Braintree merchant ID is invalid');
  }

  return `${merchantId}.json`;
}

// A policy that could not be used: no policy, the reason as `source`, and one
// warning that tells the merchant automatic assignment is in use instead.
function unusablePolicy(source, code, message) {
  return Object.freeze({
    policy: null,
    source,
    warnings: Object.freeze([warning(code, message)]),
  });
}

function unreadablePolicy(error, merchantId) {
  if (error?.code === 'ENOENT') {
    return unusablePolicy(
      'missing',
      'POLICY_NOT_FOUND',
      `No routing policy was found for gateway ${merchantId}; automatic assignment is active.`
    );
  }

  return unusablePolicy(
    'unreadable',
    'POLICY_UNREADABLE',
    `The routing policy for gateway ${merchantId} could not be read; automatic assignment is active.`
  );
}

function parsePolicyJson(contents, merchantId) {
  try {
    return { policy: JSON.parse(contents) };
  } catch {
    return {
      unusable: unusablePolicy(
        'invalid',
        'POLICY_INVALID_JSON',
        `The routing policy for gateway ${merchantId} is not valid JSON; automatic assignment is active.`
      ),
    };
  }
}

async function loadRoutingPolicy({
  merchantId,
  policiesDirectory = DEFAULT_POLICIES_DIRECTORY,
} = {}) {
  const policyPath = path.join(policiesDirectory, safePolicyFilename(merchantId));

  let contents;
  try {
    contents = await fs.readFile(policyPath, 'utf8');
  } catch (error) {
    return unreadablePolicy(error, merchantId);
  }

  const parsed = parsePolicyJson(contents, merchantId);
  if (parsed.unusable) return parsed.unusable;

  const { policy } = parsed;
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
    return unusablePolicy(
      'invalid',
      'POLICY_INVALID',
      `The routing policy for gateway ${merchantId} is invalid; automatic assignment is active.`
    );
  }

  if (policy.merchantId !== merchantId) {
    return unusablePolicy(
      'mismatch',
      'POLICY_MERCHANT_ID_MISMATCH',
      `The routing policy does not match connected gateway ${merchantId}; the whole policy was ignored.`
    );
  }

  return Object.freeze({
    policy: deepFreeze(structuredClone(policy)),
    source: 'loaded',
    warnings: Object.freeze([]),
  });
}

module.exports = {
  DEFAULT_POLICIES_DIRECTORY,
  loadRoutingPolicy,
  safePolicyFilename,
  warning,
};
