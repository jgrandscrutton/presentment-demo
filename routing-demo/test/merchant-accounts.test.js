'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  getRuntimeCatalogService,
  resetRuntimeCatalogServiceForTests,
  setRuntimeCatalogService,
} = require('../lib/catalog/runtime');
const { createCatalogService } = require('../lib/catalog/service');
const { validateMerchantAccounts } = require('../lib/catalog/validate-catalog');

test.afterEach(() => resetRuntimeCatalogServiceForTests());

function makeService() {
  return createCatalogService({
    gateway: {},
    merchantId: 'config-fixture',
    discover: async () => [{
      merchantAccountId: 'dynamic-account',
      currency: 'CAD',
      status: 'active',
      isDefault: true,
    }],
    policyLoader: async () => ({ policy: null, warnings: [] }),
    now: () => new Date('2026-10-15T12:00:00.000Z'),
  });
}

test('config accessors expose only the configured runtime catalog', async () => {
  const service = setRuntimeCatalogService(makeService());
  await getRuntimeCatalogService().refresh();

  const accounts = getRuntimeCatalogService().getMerchantAccounts();
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].merchantAccountId, 'dynamic-account');
  assert.equal(getRuntimeCatalogService().getMerchantAccountByKey('dynamic-account').currency, 'CAD');
  assert.deepEqual(getRuntimeCatalogService().getPublicMerchantAccounts(), accounts);
  assert.deepEqual(getRuntimeCatalogService().getState(), service.getState());
});

test('catalog schema permits unassigned accounts but rejects duplicate active routes', () => {
  const base = {
    key: 'default-account',
    label: 'GBP account (default-account)',
    merchantAccountId: 'default-account',
    currency: 'GBP',
    paymentTypes: ['one_time', 'recurring'],
    paymentMethods: ['card'],
    threeDSecurePolicy: 'optional',
    purpose: 'Automatically assigned.',
    environment: 'sandbox',
    status: 'active',
    isDefault: true,
  };
  const available = {
    ...base,
    key: 'available-account',
    merchantAccountId: 'available-account',
    label: 'GBP account (available-account)',
    paymentTypes: [],
    purpose: 'Available, not assigned.',
    isDefault: false,
  };

  assert.equal(validateMerchantAccounts([base, available]), true);
  assert.throws(
    () => validateMerchantAccounts([
      base,
      { ...available, paymentTypes: ['one_time'] },
    ]),
    /Duplicate active routing target/
  );
  assert.throws(
    () => validateMerchantAccounts([{
      ...base,
      status: 'suspended',
      paymentMethods: [],
    }]),
    /default account must be active/
  );
  assert.throws(
    () => validateMerchantAccounts([{ ...base, paymentMethods: ['paypal'] }]),
    /must include "card"/
  );
  assert.throws(
    () => validateMerchantAccounts([{
      ...base,
      paymentMethods: ['card', 'venmo'],
    }]),
    /unsupported method "venmo"/
  );
  assert.throws(
    () => validateMerchantAccounts([{ ...base, threeDSecurePolicy: 'sometimes' }]),
    /threeDSecurePolicy must be "required" or "optional"/
  );
  const missingThreeDSecurePolicy = { ...base };
  delete missingThreeDSecurePolicy.threeDSecurePolicy;
  assert.throws(
    () => validateMerchantAccounts([missingThreeDSecurePolicy]),
    /missing required field "threeDSecurePolicy"/
  );
});
