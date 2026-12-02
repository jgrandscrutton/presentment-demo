'use strict';

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function safeString(value, maxLength = 300) {
  const resolved = nonEmptyString(value);
  return resolved ? resolved.slice(0, maxLength) : null;
}

function safeDate(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

// Request bodies that are not plain objects are treated as empty.
function bodyObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

module.exports = {
  bodyObject,
  nonEmptyString,
  safeDate,
  safeString,
};
