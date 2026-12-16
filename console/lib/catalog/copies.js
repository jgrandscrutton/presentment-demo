'use strict';

// Freezing and copying helpers so catalog state handed to callers cannot be
// mutated. Used by the catalog modules.

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);

  for (const child of Object.values(value)) {
    deepFreeze(child, seen);
  }

  return Object.freeze(value);
}

function frozenCopy(value) {
  return deepFreeze(structuredClone(value));
}

module.exports = {
  deepFreeze,
  frozenCopy,
};
