'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { runOneTimePayment } = require('../lib/payments/one-time-payment');
const { normalizeDeviceData, DEVICE_DATA_MAX_LENGTH } = require('../lib/payments/device-data');
const { summarizeGatewayResult } = require('../lib/braintree/summaries');
const { buildDemoScenarios, cardTriggeredScenarioIds } = require('../lib/demo/scenarios');
const { publicDecision } = require('../lib/intent');
const { resolveRoute } = require('../lib/routing/resolve-route');
const { redact, REDACTED } = require('../lib/inspector/redact');
const {
  LOW_VALUE_EXEMPTION_LIMITS,
  lowValueExemptionLimitFor,
} = require('../lib/three-d-secure');

function account(merchantAccountId, currency, paymentTypes, {
  isDefault = false,
  threeDSecurePolicy = 'optional',
  paymentMethods = ['card'],
} = {}) {
  return {
    key: merchantAccountId,
    label: `${currency} store`,
    merchantAccountId,
    currency,
    paymentTypes: [...paymentTypes],
    paymentMethods: [...paymentMethods],
    threeDSecurePolicy,
    paymentTypeSources: Object.fromEntries(paymentTypes.map((type) => [type, 'policy'])),
    routingReasons: Object.fromEntries(paymentTypes.map((type) => [type, 'Matched by merchant policy'])),
    environment: 'sandbox',
    status: 'active',
    isDefault,
    assignmentState: 'assigned',
  };
}

const ACCOUNTS = Object.freeze([
  account('account-gbp', 'GBP', ['one_time', 'recurring'], { isDefault: true }),
  account('account-eur', 'EUR', ['one_time'], { threeDSecurePolicy: 'required' }),
]);

function createGateway({ saleResult }) {
  const calls = { sale: [] };
  return {
    calls,
    client: {
      async inspectPaymentMethodNonce() {
        return { details: { cardType: 'Visa', lastTwo: '11' } };
      },
      async createSale(request) {
        calls.sale.push(structuredClone(request));
        return typeof saleResult === 'function' ? saleResult(request) : structuredClone(saleResult);
      },
    },
  };
}

function createStore() {
  const events = [];
  return {
    events,
    append(event) {
      const stored = { ...structuredClone(event), id: `event-${events.length + 1}` };
      events.push(stored);
      return structuredClone(stored);
    },
  };
}

function approvedSale(overrides = {}) {
  return {
    success: true,
    transaction: {
      id: 'txn-1',
      status: 'submitted_for_settlement',
      amount: '10.00',
      currencyIsoCode: 'GBP',
      merchantAccountId: 'account-gbp',
      paymentInstrumentType: 'credit_card',
      processorResponseCode: '1000',
      ...overrides,
    },
  };
}

async function pay(body, gateway, store = createStore()) {
  return runOneTimePayment({
    gateway: () => gateway.client,
    store,
    logger: { error() {} },
    merchantId: 'sandbox_merchant',
    now: () => 1_797_000_000_000,
    generateId: () => 'request-id',
    accounts: ACCOUNTS,
  }, body);
}

const baseBody = {
  scenarioId: 'gbp-one-time',
  currency: 'GBP',
  paymentType: 'one_time',
  amount: '10.00',
  transactionMode: 'submit_for_settlement',
  expectedOutcome: 'approved',
  paymentMethod: 'card',
  paymentMethodNonce: 'fake-nonce-features',
};

// ---- Device data -----------------------------------------------------------

test('normalizeDeviceData trims, treats blanks as absent, and refuses wrong types and oversized text', () => {
  assert.equal(normalizeDeviceData(undefined), null);
  assert.equal(normalizeDeviceData(null), null);
  assert.equal(normalizeDeviceData('   '), null);
  assert.equal(normalizeDeviceData('  abc  '), 'abc');
  assert.throws(() => normalizeDeviceData(42), (error) => error.code === 'INVALID_DEVICE_DATA');
  assert.throws(
    () => normalizeDeviceData('x'.repeat(DEVICE_DATA_MAX_LENGTH + 1)),
    (error) => error.code === 'INVALID_DEVICE_DATA' && !String(error.message).includes('xxxx')
  );
});

test('a one-time payment forwards device data to Braintree only, never to the audit trail or response', async () => {
  const gateway = createGateway({ saleResult: approvedSale() });
  const store = createStore();
  const deviceData = 'device-data-payment-fixture';

  const result = await pay({ ...baseBody, deviceData }, gateway, store);

  assert.equal(result.status, 200);
  assert.equal(gateway.calls.sale[0].deviceData, deviceData);
  assert.doesNotMatch(JSON.stringify(result.body), /device-data-payment-fixture/);
  assert.doesNotMatch(JSON.stringify(store.events), /device-data-payment-fixture/);
});

test('a one-time payment without device data sends no deviceData field', async () => {
  const gateway = createGateway({ saleResult: approvedSale() });

  await pay(baseBody, gateway);

  assert.equal(Object.hasOwn(gateway.calls.sale[0], 'deviceData'), false);
});

test('a malformed device data value stops before Braintree is called', async () => {
  const gateway = createGateway({ saleResult: approvedSale() });

  await assert.rejects(
    pay({ ...baseBody, deviceData: { nested: 'object' } }, gateway),
    (error) => error.code === 'INVALID_DEVICE_DATA' && error.status === 400
  );
  assert.equal(gateway.calls.sale.length, 0);
});

// ---- Proof indicators ------------------------------------------------------

test('the result summary keeps the documented risk, network and address fields and drops anything else', () => {
  const summary = summarizeGatewayResult({
    success: true,
    transaction: {
      id: 'txn-proof',
      status: 'submitted_for_settlement',
      processedWithNetworkToken: true,
      networkTransactionId: 'network-id-fixture',
      avsPostalCodeResponseCode: 'N',
      avsStreetAddressResponseCode: 'M',
      cvvResponseCode: 'U',
      riskData: {
        decision: 'Review',
        decisionReasons: ['reason-a'],
        deviceDataCaptured: true,
        fraudServiceProvider: 'provider-fixture',
        transactionRiskScore: 40,
        unlistedField: 'must-not-appear',
      },
    },
  });

  assert.equal(summary.transaction.processedWithNetworkToken, true);
  assert.equal(summary.transaction.networkTransactionId, 'network-id-fixture');
  assert.equal(summary.transaction.avsPostalCodeResponseCode, 'N');
  assert.equal(summary.transaction.avsStreetAddressResponseCode, 'M');
  assert.equal(summary.transaction.cvvResponseCode, 'U');
  assert.deepEqual(summary.transaction.riskData, {
    decision: 'Review',
    decisionReasons: ['reason-a'],
    deviceDataCaptured: true,
    fraudServiceProvider: 'provider-fixture',
    transactionRiskScore: 40,
  });
  assert.doesNotMatch(JSON.stringify(summary), /must-not-appear/);
});

test('a transaction without riskData carries no riskData key rather than an invented decision', () => {
  const summary = summarizeGatewayResult({
    success: true,
    transaction: { id: 'txn-plain', status: 'submitted_for_settlement' },
  });

  assert.equal(Object.hasOwn(summary.transaction, 'riskData'), false);
  assert.equal(Object.hasOwn(summary.transaction, 'processedWithNetworkToken'), false);
});

// ---- Fraud presets ---------------------------------------------------------

test('fraud presets are labelled as needing Fraud Protection Advanced and carry their documented test cards', () => {
  const scenarios = buildDemoScenarios(ACCOUNTS);
  const review = scenarios.find((scenario) => scenario.id === 'gbp-fraud-review');
  const rejected = scenarios.find((scenario) => scenario.id === 'gbp-fraud-rejected');

  assert.equal(review.fraudCardNumber, '4111140000000002');
  assert.equal(review.expectedOutcome, 'approved');
  assert.match(review.subtitle, /Optional\. Needs Fraud Protection Advanced in the Sandbox\./);
  assert.equal(rejected.fraudCardNumber, '4000111111111511');
  assert.equal(rejected.expectedOutcome, 'gateway_rejected');
  assert.equal(rejected.cardTriggeredOutcome, true);
  assert.match(rejected.subtitle, /Optional\. Needs Fraud Protection Advanced in the Sandbox\./);
  assert.deepEqual([...cardTriggeredScenarioIds(ACCOUNTS)], ['gbp-fraud-rejected']);
});

test('a fraud rejection preset is validated by its card, not a trigger amount', async () => {
  const rejection = {
    success: false,
    transaction: {
      id: 'txn-fraud',
      status: 'gateway_rejected',
      gatewayRejectionReason: 'fraud',
      amount: '10.00',
      currencyIsoCode: 'GBP',
      merchantAccountId: 'account-gbp',
      paymentInstrumentType: 'credit_card',
    },
  };
  const gateway = createGateway({ saleResult: rejection });

  const result = await pay({
    ...baseBody,
    scenarioId: 'gbp-fraud-rejected',
    expectedOutcome: 'gateway_rejected',
    amount: '10.00',
  }, gateway);

  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.demoOutcome.actual, 'gateway_rejected');
  assert.equal(gateway.calls.sale.length, 1);
});

test('the amount-triggered gateway rejection still requires its exact Sandbox amount', async () => {
  const gateway = createGateway({ saleResult: approvedSale() });

  await assert.rejects(
    pay({ ...baseBody, expectedOutcome: 'gateway_rejected', amount: '10.00' }, gateway),
    (error) => error.code === 'INVALID_AMOUNT'
  );
  assert.equal(gateway.calls.sale.length, 0);
});

test('a fraud review preset is approved and its riskData decision is returned to the browser', async () => {
  const gateway = createGateway({
    saleResult: approvedSale({
      riskData: { decision: 'Review', deviceDataCaptured: true },
    }),
  });

  const result = await pay({
    ...baseBody,
    scenarioId: 'gbp-fraud-review',
    deviceData: 'device-data-review-fixture',
  }, gateway);

  assert.equal(result.status, 200);
  assert.equal(result.body.braintreeResult.transaction.riskData.decision, 'Review');
  assert.equal(result.body.braintreeResult.transaction.riskData.deviceDataCaptured, true);
});

// ---- Exemption, redaction, routing text ------------------------------------

test('the low-value exemption limit exists only where it is documented', () => {
  assert.equal(lowValueExemptionLimitFor('EUR'), '30.00');
  assert.equal(lowValueExemptionLimitFor('GBP'), null);
  assert.equal(lowValueExemptionLimitFor('JPY'), null);
  assert.ok(Object.isFrozen(LOW_VALUE_EXEMPTION_LIMITS));
});

test('device data is redacted wherever a value is redacted', () => {
  const redacted = redact({ deviceData: 'device-data-secret', nested: { deviceData: 'other' } });

  assert.equal(redacted.deviceData, REDACTED);
  assert.equal(redacted.nested.deviceData, REDACTED);
});

test('the route decision exposes the raw routing text as a technical field and plain text as the reason', () => {
  const decision = resolveRoute({ currency: 'GBP', paymentType: 'one_time' }, ACCOUNTS);
  const payload = publicDecision(decision);

  assert.match(payload.reason, /^GBP store takes GBP one-time payments\./);
  assert.equal(payload.technicalReason, 'Matched by merchant policy');
  assert.equal(payload.trace[0].merchantAccountId, 'account-gbp');
});

test('a Braintree result that differs from the plan names the outcome with the runner labels', () => {
  const { unexpectedOutcomeMessage } = require('../lib/payments/one-time-observation');
  assert.equal(
    unexpectedOutcomeMessage({ actual: 'gateway_rejected', expected: 'approved', paymentMethod: 'card', paymentApproved: false }),
    'Braintree rejected this payment (Rejected by Braintree), but the plan was Approved.'
  );
  assert.equal(
    unexpectedOutcomeMessage({ actual: 'processor_declined', expected: 'approved', paymentMethod: 'paypal', paymentApproved: false }),
    'Braintree declined this payment (Declined by PayPal), but the plan was Approved.'
  );
  assert.equal(
    unexpectedOutcomeMessage({ actual: 'processor_declined', expected: 'approved', paymentMethod: 'card', paymentApproved: false }),
    'Braintree declined this payment (Declined by the bank), but the plan was Approved.'
  );
  assert.equal(
    unexpectedOutcomeMessage({ actual: 'approved', expected: 'gateway_rejected', paymentMethod: 'paypal', paymentApproved: true }),
    'Braintree approved this payment, but the plan was Rejected by Braintree. Do not retry this transaction.'
  );
  for (const message of [
    unexpectedOutcomeMessage({ actual: 'gateway_rejected', expected: 'processor_declined', paymentMethod: 'paypal', paymentApproved: false }),
    unexpectedOutcomeMessage({ actual: 'failed', expected: 'approved', paymentMethod: 'card', paymentApproved: false }),
  ]) {
    assert.doesNotMatch(message, /gateway|processor|_|\bfailed\b/);
  }
});
