'use strict';

// File operations for the routing-policy overlay: where a gateway's policy and its
// presenter baseline live, reading an optional file, writing a file atomically, and
// putting back a snapshot. Used by policy-writer.js.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const { safePolicyFilename } = require('./policy');

// The policy file is <merchantId>.json. The presenter baseline sits beside it as
// <merchantId>.presenter-baseline.json. That name ends in .json, so the repository's
// routing-policy ignore rule covers it. It can contain the connected merchant ID and
// must never be treated as a source-controlled example policy.
function policyPathsFor(policiesDirectory, merchantId) {
  const filename = safePolicyFilename(merchantId);
  return {
    policyPath: path.join(policiesDirectory, filename),
    baselinePath: path.join(
      policiesDirectory,
      `${filename.slice(0, -'.json'.length)}.presenter-baseline.json`
    ),
  };
}

async function readOptional(filePath) {
  try {
    return { exists: true, contents: await fs.readFile(filePath, 'utf8') };
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, contents: null };
    throw error;
  }
}

async function writeAtomically(filePath, contents) {
  const directory = path.dirname(filePath);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporaryPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`
  );
  try {
    await fs.writeFile(temporaryPath, contents, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    await fs.rename(temporaryPath, filePath);
    await fs.chmod(filePath, 0o600);
  } catch (error) {
    try {
      await fs.unlink(temporaryPath);
    } catch (cleanupError) {
      if (cleanupError?.code !== 'ENOENT') error.cleanupError = cleanupError;
    }
    throw error;
  }
}

// Puts a snapshot back: rewrites the saved contents, or removes the file when the
// snapshot says it did not exist.
async function replaceOptional(filePath, snapshot) {
  if (snapshot.exists) {
    await writeAtomically(filePath, snapshot.contents);
    return;
  }
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

module.exports = {
  policyPathsFor,
  readOptional,
  replaceOptional,
  writeAtomically,
};
