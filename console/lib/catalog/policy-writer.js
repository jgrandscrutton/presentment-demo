'use strict';

// Saves and restores the routing-policy file for the connected gateway. It keeps a
// presenter baseline to restore, and rolls the file back if the refreshed catalog
// does not match the change. Writes are serialised. The pure build step lives in
// policy-build.js; file operations in policy-files.js; post-refresh checks in
// policy-refresh-check.js. Used by routes/routing-rules.js.

const { DEFAULT_POLICIES_DIRECTORY } = require('./policy');
const { buildRoutingPolicy } = require('./policy-build');
const { PolicyUpdateError } = require('./policy-update-error');
const {
  policyPathsFor,
  readOptional,
  replaceOptional,
  writeAtomically,
} = require('./policy-files');
const {
  assertRefreshResult,
  assertRefreshedPolicy,
} = require('./policy-refresh-check');

function assertRefreshFunction(refresh) {
  if (typeof refresh !== 'function') {
    throw new TypeError('A catalog refresh function is required');
  }
}

function assertWriterOptions(policiesDirectory, fileOperations) {
  if (typeof policiesDirectory !== 'string' || policiesDirectory.trim() === '') {
    throw new TypeError('A routing policies directory is required');
  }
  if (!fileOperations || typeof fileOperations !== 'object' || Array.isArray(fileOperations)) {
    throw new TypeError('Policy file operations must be an object');
  }
  const replaceForRollback = fileOperations.replaceOptional || replaceOptional;
  if (typeof replaceForRollback !== 'function') {
    throw new TypeError('The rollback file operation must be a function');
  }
  return replaceForRollback;
}

// The first save for a gateway records the file as it was, so that restore can
// put the presenter's starting point back. Later saves leave the baseline alone.
async function ensureBaseline(merchantId, policyPath, baselinePath) {
  const existing = await readOptional(baselinePath);
  if (existing.exists) return;
  const current = await readOptional(policyPath);
  const baseline = {
    version: 1,
    merchantId,
    existed: current.exists,
    contents: current.contents,
  };
  await writeAtomically(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
}

function parseBaseline(contents) {
  try {
    return JSON.parse(contents);
  } catch {
    throw new PolicyUpdateError('The presenter baseline is invalid.', {
      code: 'POLICY_BASELINE_INVALID',
    });
  }
}

function assertBaselineFor(baseline, merchantId) {
  if (
    baseline?.version !== 1 ||
    baseline.merchantId !== merchantId.trim() ||
    typeof baseline.existed !== 'boolean' ||
    (baseline.existed && typeof baseline.contents !== 'string')
  ) {
    throw new PolicyUpdateError('The presenter baseline does not match this gateway.', {
      code: 'POLICY_BASELINE_INVALID',
    });
  }
}

async function loadBaseline(baselinePath, merchantId) {
  const baselineFile = await readOptional(baselinePath);
  if (!baselineFile.exists) {
    throw new PolicyUpdateError('No presenter baseline has been captured yet.', {
      code: 'POLICY_BASELINE_NOT_FOUND',
    });
  }
  const baseline = parseBaseline(baselineFile.contents);
  assertBaselineFor(baseline, merchantId);
  return baseline;
}

// Restores the previous file after a failed change. The file is put back before
// the catalog refresh is retried, so the catalog reads the restored file.
async function rollback(replaceForRollback, policyPath, snapshot, refresh) {
  await replaceForRollback(policyPath, snapshot);
  try {
    await refresh();
  } catch {
    // The original file is restored even if the external discovery retry fails.
  }
}

async function rollbackAfterFailure({
  replaceForRollback,
  policyPath,
  snapshot,
  refresh,
  originalError,
}) {
  try {
    await rollback(replaceForRollback, policyPath, snapshot, refresh);
  } catch (rollbackError) {
    throw new PolicyUpdateError(
      'The policy change failed and the previous overlay could not be restored automatically. Stop route edits and inspect the local policy file before continuing.',
      {
        code: 'POLICY_ROLLBACK_FAILED',
        cause: new AggregateError(
          [originalError, rollbackError],
          'The policy update and its rollback both failed.'
        ),
      }
    );
  }
}

// Runs one file change and its refresh check. On any failure the previous file
// is put back. A PolicyUpdateError passes through; anything else is reported
// with the caller's message.
async function applyOrRollBack({
  replaceForRollback,
  policyPath,
  previous,
  refresh,
  failureMessage,
  apply,
}) {
  try {
    return await apply();
  } catch (error) {
    await rollbackAfterFailure({
      replaceForRollback,
      policyPath,
      snapshot: previous,
      refresh,
      originalError: error,
    });
    if (error instanceof PolicyUpdateError) throw error;
    throw new PolicyUpdateError(failureMessage, { cause: error });
  }
}

async function writeAndVerifyPolicy({ policyPath, policy, merchantId, accounts, refresh }) {
  await writeAtomically(policyPath, `${JSON.stringify(policy, null, 2)}\n`);
  const state = assertRefreshedPolicy(
    assertRefreshResult(await refresh()),
    { merchantId: merchantId.trim(), accounts, policy }
  );
  return { policy, state };
}

async function restoreAndVerifyBaseline({ policyPath, baseline, refresh }) {
  await replaceOptional(policyPath, {
    exists: baseline.existed,
    contents: baseline.contents,
  });
  const state = assertRefreshResult(await refresh(), {
    allowMissingPolicy: !baseline.existed,
  });
  return { state };
}

function createPolicyWriter({
  policiesDirectory = DEFAULT_POLICIES_DIRECTORY,
  fileOperations = {},
} = {}) {
  const replaceForRollback = assertWriterOptions(policiesDirectory, fileOperations);
  let pending = Promise.resolve();

  function exclusively(operation) {
    const result = pending.then(operation, operation);
    pending = result.then(() => undefined, () => undefined);
    return result;
  }

  function save({ merchantId, accounts, assignments, refresh } = {}) {
    return exclusively(async () => {
      assertRefreshFunction(refresh);
      const policy = buildRoutingPolicy({ merchantId, accounts, assignments });
      const { policyPath, baselinePath } = policyPathsFor(policiesDirectory, merchantId);
      await ensureBaseline(merchantId.trim(), policyPath, baselinePath);
      const previous = await readOptional(policyPath);
      return applyOrRollBack({
        replaceForRollback,
        policyPath,
        previous,
        refresh,
        failureMessage: 'The routing policy could not be saved safely.',
        apply: () => writeAndVerifyPolicy({
          policyPath,
          policy,
          merchantId,
          accounts,
          refresh,
        }),
      });
    });
  }

  function restore({ merchantId, refresh } = {}) {
    return exclusively(async () => {
      assertRefreshFunction(refresh);
      const { policyPath, baselinePath } = policyPathsFor(policiesDirectory, merchantId);
      const baseline = await loadBaseline(baselinePath, merchantId);
      const previous = await readOptional(policyPath);
      return applyOrRollBack({
        replaceForRollback,
        policyPath,
        previous,
        refresh,
        failureMessage: 'The baseline policy could not be restored safely.',
        apply: () => restoreAndVerifyBaseline({ policyPath, baseline, refresh }),
      });
    });
  }

  async function hasBaseline({ merchantId } = {}) {
    const { baselinePath } = policyPathsFor(policiesDirectory, merchantId);
    return (await readOptional(baselinePath)).exists;
  }

  return Object.freeze({ hasBaseline, restore, save });
}

module.exports = {
  PolicyUpdateError,
  buildRoutingPolicy,
  createPolicyWriter,
};
