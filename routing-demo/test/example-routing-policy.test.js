'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadRoutingPolicy } = require('../lib/catalog/policy');
const { buildMerchantAccountCatalog } = require('../lib/catalog/build-catalog');
const { normalizeMerchantAccount } = require('../lib/braintree/discover-merchant-accounts');

const EXAMPLE_POLICY = path.join(__dirname, '..', 'config', 'routing-policies', 'example.json');
const GATEWAY = 'example-gateway';

// The presenter copies the example, sets the gateway and account IDs, and loads it
// the same way the console does at start-up.
function presenterCopy({ primaryId, subscriptionId, merchantId = GATEWAY }) {
  const policy = JSON.parse(fs.readFileSync(EXAMPLE_POLICY, 'utf8'));
  policy.merchantId = merchantId;
  policy.accounts = {
    [primaryId]: policy.accounts.example_primary_account,
    [subscriptionId]: policy.accounts.example_subscription_account,
  };
  return policy;
}

function discovered(id, currencyIsoCode, { isDefault = false } = {}) {
  return normalizeMerchantAccount({ id, currencyIsoCode, status: 'active', default: isDefault });
}

async function buildWithPolicy(t, policy, accounts) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'example-policy-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, `${policy.merchantId}.json`), `${JSON.stringify(policy, null, 2)}\n`);
  const loaded = await loadRoutingPolicy({ merchantId: GATEWAY, policiesDirectory: directory });
  assert.equal(loaded.source, 'loaded', 'the real loader accepts the file');
  return buildMerchantAccountCatalog({
    merchantId: GATEWAY,
    discoveredAccounts: accounts,
    policy: loaded.policy,
    warnings: loaded.warnings,
  });
}

test('the tracked example policy is a valid, loadable policy once the IDs are set', async (t) => {
  const policy = presenterCopy({ primaryId: 'primary-sales', subscriptionId: 'subscriptions' });
  const catalog = await buildWithPolicy(t, policy, [
    discovered('primary-sales', 'GBP', { isDefault: true }),
    discovered('subscriptions', 'GBP'),
  ]);
  assert.equal(catalog.policyStatus, 'applied', catalog.warnings.map((warning) => warning.message).join(' | '));
  assert.equal(catalog.warnings.some((warning) => warning.code === 'POLICY_DUPLICATE_ROUTE'), false);
});

test('the example split works when both accounts share a currency, and across two currencies', async (t) => {
  const sameCurrency = await buildWithPolicy(
    t,
    presenterCopy({ primaryId: 'primary-sales', subscriptionId: 'subscriptions' }),
    [discovered('primary-sales', 'GBP', { isDefault: true }), discovered('subscriptions', 'GBP')]
  );
  assert.equal(sameCurrency.policyStatus, 'applied');

  const crossCurrency = await buildWithPolicy(
    t,
    presenterCopy({ primaryId: 'primary-sales', subscriptionId: 'subscriptions' }),
    [discovered('primary-sales', 'GBP', { isDefault: true }), discovered('subscriptions', 'USD')]
  );
  assert.equal(crossCurrency.policyStatus, 'applied');
});

test('the example never gives two accounts the same payment route in a currency', () => {
  const policy = JSON.parse(fs.readFileSync(EXAMPLE_POLICY, 'utf8'));
  const claims = new Map();
  for (const account of Object.values(policy.accounts)) {
    for (const paymentType of account.paymentTypes) {
      claims.set(paymentType, (claims.get(paymentType) || 0) + 1);
    }
  }
  for (const [paymentType, count] of claims) {
    assert.equal(count, 1, `${paymentType} is claimed by ${count} accounts in the example`);
  }
});
