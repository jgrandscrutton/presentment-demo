'use strict';

// Rejects a merchant account catalog that is unsafe to route against (duplicate
// keys or IDs, unknown payment types or methods, two active accounts on one route,
// no single active default). Used by ./build-catalog.js.

const { PAYMENT_TYPES } = require('../payments/payment-types');
const { IMPLEMENTED_PAYMENT_METHODS } = require('../payment-methods');
const { THREE_D_SECURE_POLICIES } = require('../three-d-secure');

const ALLOWED_PAYMENT_TYPES = new Set(PAYMENT_TYPES);
const REQUIRED_FIELDS = [
  'key',
  'label',
  'merchantAccountId',
  'currency',
  'paymentTypes',
  'paymentMethods',
  'threeDSecurePolicy',
  'purpose',
  'environment',
  'status',
  'isDefault',
];

function assertNonEmptyString(value, path) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${path} must be a non-empty string`);
  }
}

function assertAccountIsObject(account, fieldPath) {
  if (!account || typeof account !== 'object' || Array.isArray(account)) {
    throw new TypeError(`${fieldPath} must be an object`);
  }
}

function assertRequiredFields(account, fieldPath) {
  for (const field of REQUIRED_FIELDS) {
    if (!Object.hasOwn(account, field)) {
      throw new TypeError(`${fieldPath} is missing required field "${field}"`);
    }
  }
}

// Keys and merchant account IDs must each be unique across the whole catalog.
function assertUniqueIdentity(account, fieldPath, seen) {
  assertNonEmptyString(account.key, `${fieldPath}.key`);
  if (seen.keys.has(account.key)) {
    throw new TypeError(`Duplicate merchant account key "${account.key}"`);
  }
  seen.keys.add(account.key);

  assertNonEmptyString(account.merchantAccountId, `${fieldPath}.merchantAccountId`);
  if (seen.merchantAccountIds.has(account.merchantAccountId)) {
    throw new TypeError(`Duplicate merchant account ID "${account.merchantAccountId}"`);
  }
  seen.merchantAccountIds.add(account.merchantAccountId);
}

function assertDescriptiveFields(account, fieldPath) {
  assertNonEmptyString(account.label, `${fieldPath}.label`);
  assertNonEmptyString(account.purpose, `${fieldPath}.purpose`);
  assertNonEmptyString(account.status, `${fieldPath}.status`);

  if (typeof account.currency !== 'string' || !/^[A-Z]{3}$/.test(account.currency)) {
    throw new TypeError(
      `${fieldPath}.currency must be a three-letter uppercase currency code`
    );
  }
}

// An active account may hold each currency and payment type route only once
// across the catalog.
function assertPaymentTypes(account, fieldPath, activeRoutes) {
  if (!Array.isArray(account.paymentTypes)) {
    throw new TypeError(`${fieldPath}.paymentTypes must be an array`);
  }

  const paymentTypes = new Set();
  for (const paymentType of account.paymentTypes) {
    if (!ALLOWED_PAYMENT_TYPES.has(paymentType)) {
      throw new TypeError(
        `${fieldPath}.paymentTypes contains unsupported type "${paymentType}"`
      );
    }
    if (paymentTypes.has(paymentType)) {
      throw new TypeError(
        `${fieldPath}.paymentTypes contains duplicate type "${paymentType}"`
      );
    }
    paymentTypes.add(paymentType);

    if (account.status === 'active') {
      const route = `${account.currency}:${paymentType}`;
      if (activeRoutes.has(route)) {
        throw new TypeError(`Duplicate active routing target "${route}"`);
      }
      activeRoutes.add(route);
    }
  }
}

function assertPaymentMethods(account, fieldPath) {
  if (!Array.isArray(account.paymentMethods)) {
    throw new TypeError(`${fieldPath}.paymentMethods must be an array`);
  }

  const paymentMethods = new Set();
  for (const paymentMethod of account.paymentMethods) {
    if (!IMPLEMENTED_PAYMENT_METHODS.has(paymentMethod)) {
      throw new TypeError(
        `${fieldPath}.paymentMethods contains unsupported method "${paymentMethod}"`
      );
    }
    if (paymentMethods.has(paymentMethod)) {
      throw new TypeError(
        `${fieldPath}.paymentMethods contains duplicate method "${paymentMethod}"`
      );
    }
    paymentMethods.add(paymentMethod);
  }

  if (account.status === 'active' && !paymentMethods.has('card')) {
    throw new TypeError(`${fieldPath}.paymentMethods must include "card"`);
  }
  if (account.status !== 'active' && paymentMethods.size > 0) {
    throw new TypeError(
      `${fieldPath}.paymentMethods must be empty when the account is inactive`
    );
  }
}

function assertAccountSettings(account, fieldPath) {
  if (!THREE_D_SECURE_POLICIES.has(account.threeDSecurePolicy)) {
    throw new TypeError(
      `${fieldPath}.threeDSecurePolicy must be "required" or "optional"`
    );
  }

  if (account.environment !== 'sandbox') {
    throw new TypeError(`${fieldPath}.environment must be "sandbox"`);
  }

  if (typeof account.isDefault !== 'boolean') {
    throw new TypeError(`${fieldPath}.isDefault must be a boolean`);
  }
}

function validateAccount(account, index, seen) {
  const fieldPath = `Merchant account at index ${index}`;

  assertAccountIsObject(account, fieldPath);
  assertRequiredFields(account, fieldPath);
  assertUniqueIdentity(account, fieldPath, seen);
  assertDescriptiveFields(account, fieldPath);
  assertPaymentTypes(account, fieldPath, seen.activeRoutes);
  assertPaymentMethods(account, fieldPath);
  assertAccountSettings(account, fieldPath);
}

// The catalog needs exactly one default account, and it must be active.
function assertSingleActiveDefault(defaultAccounts) {
  if (defaultAccounts.length !== 1) {
    throw new TypeError('Merchant account catalog must contain exactly one default account');
  }
  if (defaultAccounts[0].status !== 'active') {
    throw new TypeError('Merchant account catalog default account must be active');
  }
}

function validateMerchantAccounts(accounts) {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new TypeError('Merchant account catalog must be a non-empty array');
  }

  const seen = {
    keys: new Set(),
    merchantAccountIds: new Set(),
    activeRoutes: new Set(),
  };
  const defaultAccounts = [];

  accounts.forEach((account, index) => {
    validateAccount(account, index, seen);
    if (account.isDefault) defaultAccounts.push(account);
  });

  assertSingleActiveDefault(defaultAccounts);
  return true;
}

module.exports = {
  ALLOWED_PAYMENT_TYPES,
  validateMerchantAccounts,
};
