'use strict';

// The append-only local event log (data/runtime/events.json). Every route,
// audit writer and webhook receiver records through it. Every stored event is
// redacted before it reaches memory or disk, and writes take a file lock.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { redact } = require('../inspector/redact');
const { EVENTS_FILE } = require('../../paths');
const { readMerchantId } = require('../../env');

const DEFAULT_FILE_PATH = EVENTS_FILE;

const EVENT_FIELDS = Object.freeze([
  'gatewayMerchantId',
  'stage',
  'endpoint',
  'scenarioId',
  'type',
  'action',
  'intent',
  'transactionMode',
  'expectedOutcome',
  'resolvedMerchantAccountId',
  'responseMerchantAccountId',
  'verified',
  'paymentMethodType',
  'threeDSecurePolicy',
  'threeDSecureStatus',
  'liabilityShiftPossible',
  'liabilityShifted',
  'threeDSecureEvidenceScope',
  'transactionThreeDSecureAuthenticated',
  'amount',
  'currency',
  'outcome',
  'transactionStatus',
  'transactionSource',
  'recurringModel',
  'billingCycle',
  'customerId',
  'vaultEventId',
  'planId',
  'subscriptionId',
  'subscriptionStatus',
  'nextBillingDate',
  'webhookKind',
  'webhookTimestamp',
  'disputeId',
  'disputeStatus',
  'disputeReason',
  'braintreeId',
  'originalBraintreeId',
  'relatedEventId',
  'request',
  'response',
]);

const LOCK_RETRY_MS = 10;
const LOCK_TIMEOUT_MS = 5000;
const STALE_LOCK_MS = 30000;
const lockWaitArray = new Int32Array(new SharedArrayBuffer(4));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

function timestampFrom(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError('now() must return a valid Date, timestamp, or date string');
  }
  return date.toISOString();
}

function readEvents(filePath) {
  let source;
  try {
    source = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw new Error(`Could not parse event store at ${filePath}: ${error.message}`, {
      cause: error,
    });
  }

  if (!Array.isArray(parsed)) {
    throw new TypeError(`Event store at ${filePath} must contain a JSON array`);
  }

  const ids = new Set();
  return parsed.map((event, index) => {
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw new TypeError(`Event at index ${index} in ${filePath} must be an object`);
    }
    assertNonEmptyString(event.id, `Event at index ${index}.id`);
    assertNonEmptyString(event.timestamp, `Event at index ${index}.timestamp`);
    assertNonEmptyString(event.type, `Event at index ${index}.type`);
    if (ids.has(event.id)) {
      throw new TypeError(`Duplicate event ID "${event.id}" in ${filePath}`);
    }
    ids.add(event.id);

    // Flatten and sanitize data loaded from disk too. This protects callers if
    // a prior version wrote a wider object shape.
    return redact(event);
  });
}

function writeEventsAtomically(filePath, events) {
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { mode: 0o700, recursive: true });

  const temporaryPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`
  );

  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(events, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    fs.renameSync(temporaryPath, filePath);
  } catch (error) {
    try {
      fs.unlinkSync(temporaryPath);
    } catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') {
        error.cleanupError = cleanupError;
      }
    }
    throw error;
  }
}

function waitForLock() {
  Atomics.wait(lockWaitArray, 0, 0, LOCK_RETRY_MS);
}

function withFileLock(filePath, operation) {
  const directory = path.dirname(filePath);
  const lockPath = `${filePath}.lock`;
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  fs.mkdirSync(directory, { mode: 0o700, recursive: true });

  let descriptor;
  while (descriptor === undefined) {
    try {
      descriptor = fs.openSync(lockPath, 'wx', 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }

      try {
        const lockAge = Date.now() - fs.statSync(lockPath).mtimeMs;
        if (lockAge > STALE_LOCK_MS) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch (inspectionError) {
        if (inspectionError.code === 'ENOENT') {
          continue;
        }
        throw inspectionError;
      }

      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for event-store lock at ${lockPath}`);
      }

      waitForLock();
    }
  }

  try {
    return operation();
  } finally {
    fs.closeSync(descriptor);
    try {
      fs.unlinkSync(lockPath);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
  }
}

function assertAppendInput(event, isDuplicate) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new TypeError('event must be an object');
  }
  if (typeof isDuplicate !== 'function') {
    throw new TypeError('isDuplicate must be a function');
  }
}

// The stored event: the caller's redacted fields over the null defaults, with the
// store-owned gateway, ID and timestamp. The result is redacted again so that no
// custom clock or ID implementation can introduce a sensitive value.
function storedEventFor(store, safeInput) {
  const id = store.generateId();
  assertNonEmptyString(id, 'generateId() result');
  const gatewayMerchantId = store.getGatewayMerchantId();
  assertNonEmptyString(
    gatewayMerchantId,
    'getGatewayMerchantId() result'
  );
  const defaults = Object.fromEntries(EVENT_FIELDS.map((field) => [field, null]));
  const stored = {
    ...defaults,
    ...safeInput,
    // The store owns this value so callers cannot attribute an event to a
    // different gateway. Existing events loaded from disk are left alone.
    gatewayMerchantId,
    id,
    timestamp: timestampFrom(store.now()),
  };
  return { id, safeEvent: redact(stored) };
}

// Appends under the file lock. Returns a copy of the stored event, or null when
// isDuplicate matches an event that is already in the log.
function appendUnderLock(store, safeEvent, id, isDuplicate) {
  let appended = false;
  withFileLock(store.filePath, () => {
    const currentEvents = readEvents(store.filePath);
    const duplicate = currentEvents.some((candidate) =>
      Boolean(isDuplicate(clone(candidate), clone(safeEvent)))
    );
    if (duplicate) {
      store.events = currentEvents;
      return;
    }
    if (currentEvents.some((candidate) => candidate.id === id)) {
      throw new TypeError(`Duplicate generated event ID "${id}"`);
    }

    const nextEvents = [...currentEvents, safeEvent];
    writeEventsAtomically(store.filePath, nextEvents);
    store.events = nextEvents;
    appended = true;
  });

  return appended ? clone(safeEvent) : null;
}

class EventStore {
  constructor(options = {}) {
    this.filePath = options.filePath || DEFAULT_FILE_PATH;
    this.now = options.now || (() => new Date());
    this.generateId = options.generateId || (() => crypto.randomUUID());
    this.getGatewayMerchantId =
      options.getGatewayMerchantId || (() => readMerchantId());

    assertNonEmptyString(this.filePath, 'filePath');
    if (typeof this.now !== 'function') {
      throw new TypeError('now must be a function');
    }
    if (typeof this.generateId !== 'function') {
      throw new TypeError('generateId must be a function');
    }
    if (typeof this.getGatewayMerchantId !== 'function') {
      throw new TypeError('getGatewayMerchantId must be a function');
    }

    this.events = readEvents(this.filePath);
  }

  append(event) {
    return this.appendIfAbsent(event, () => false);
  }

  appendIfAbsent(event, isDuplicate) {
    assertAppendInput(event, isDuplicate);

    // Redaction also flattens SDK class instances and removes functions,
    // accessors, binary data, and cycles before they enter memory or disk.
    const safeInput = redact(event);
    assertNonEmptyString(safeInput.type, 'event.type');

    const { id, safeEvent } = storedEventFor(this, safeInput);
    return appendUnderLock(this, safeEvent, id, isDuplicate);
  }

  list() {
    this.events = readEvents(this.filePath);
    return clone(this.events);
  }

  get(id) {
    this.events = readEvents(this.filePath);
    const event = this.events.find((candidate) => candidate.id === id);
    return event ? clone(event) : undefined;
  }

  clear() {
    let removedCount;
    withFileLock(this.filePath, () => {
      const currentEvents = readEvents(this.filePath);
      removedCount = currentEvents.length;
      writeEventsAtomically(this.filePath, []);
      this.events = [];
    });
    return removedCount;
  }
}

function createEventStore(options) {
  return new EventStore(options);
}

// The shared store opens the log on first use rather than at require time, so
// an unreadable events file cannot stop the host application from loading.
let defaultStore = null;

function getDefaultStore() {
  if (!defaultStore) defaultStore = createEventStore();
  return defaultStore;
}

module.exports = {
  EVENT_FIELDS,
  append: (event) => getDefaultStore().append(event),
  appendIfAbsent: (event, isDuplicate) => getDefaultStore().appendIfAbsent(event, isDuplicate),
  clear: () => getDefaultStore().clear(),
  createEventStore,
  get: (id) => getDefaultStore().get(id),
  list: () => getDefaultStore().list(),
};
