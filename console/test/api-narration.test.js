'use strict';

// One-time payment API: the "How this payment ran" narration carried by
// responses and refusals.
// Shared setup is in test/support/api-harness.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  withHarness,
} = require('./support/api-harness');

test('one-time responses carry "How this payment ran", built from the same body the browser receives', async () => {
  const saleResult = (request) => ({
    success: true,
    message: 'Approved',
    transaction: {
      id: 'txn-narrated-001',
      status: 'submitted_for_settlement',
      type: 'sale',
      amount: request.amount,
      currencyIsoCode: 'GBP',
      merchantAccountId: request.merchantAccountId,
      paymentInstrumentType: 'credit_card',
      processorResponseCode: '1000',
      processorResponseText: 'Approved',
    },
  });

  await withHarness({ saleResult }, async ({ post }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'gbp-one-time',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '21.00',
      expectedOutcome: 'approved',
      paymentMethodNonce: 'fake-valid-nonce-narrated',
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    const keys = response.body.narration.steps.map((entry) => entry.key);
    assert.deepEqual(keys, ['details', 'one_time_token', 'routing', 'answer', 'next']);
    const answer = response.body.narration.steps.find((entry) => entry.key === 'answer');
    assert.equal(answer.kind, 'success');
    assert.equal(answer.business, 'Approved.');
    assert.equal(
      response.body.narration.steps.find((entry) => entry.key === 'routing').business,
      'Braintree used the account the rule chose: GBP one_time + recurring.'.replace(
        'GBP one_time + recurring',
        response.body.route.account.label
      )
    );
    assert.equal(response.text.includes('fake-valid-nonce-narrated'), false);
  });
});

test('a declined one-time payment is narrated as a red answer and a recorded, no-money-moved next step', async () => {
  const saleResult = (request) => ({
    success: false,
    message: 'Declined',
    transaction: {
      id: 'txn-declined-narrated',
      status: 'processor_declined',
      type: 'sale',
      amount: request.amount,
      currencyIsoCode: 'GBP',
      merchantAccountId: request.merchantAccountId,
      paymentInstrumentType: 'credit_card',
      processorResponseCode: '2001',
      processorResponseText: 'Insufficient Funds',
    },
  });

  await withHarness({ saleResult }, async ({ post }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'manual',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '2001.00',
      expectedOutcome: 'processor_declined',
      paymentMethodNonce: 'fake-valid-nonce-declined',
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.demoOutcome.matched, true);
    const answer = response.body.narration.steps.find((entry) => entry.key === 'answer');
    assert.equal(answer.kind, 'error');
    assert.equal(answer.business, 'Declined by the bank, as this test planned.');
    assert.equal(
      response.body.narration.steps.at(-1).business,
      'No money moved. The decline is recorded in Activity.'
    );
  });
});

test('a planned decline that Braintree approves is narrated as Different from the plan, never as success', async () => {
  const saleResult = (request) => ({
    success: true,
    message: 'Approved',
    transaction: {
      id: 'txn-mismatch-narrated',
      status: 'submitted_for_settlement',
      type: 'sale',
      amount: request.amount,
      currencyIsoCode: 'GBP',
      merchantAccountId: request.merchantAccountId,
      paymentInstrumentType: 'credit_card',
      processorResponseCode: '1000',
    },
  });

  await withHarness({ saleResult }, async ({ post }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'manual',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '2001.00',
      expectedOutcome: 'processor_declined',
      paymentMethodNonce: 'fake-valid-nonce-mismatch',
    });

    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'UNEXPECTED_DEMO_OUTCOME');
    const steps = response.body.narration.steps;
    assert.equal(steps.some((entry) => entry.kind === 'success'), false);
    assert.match(steps.find((entry) => entry.key === 'answer').business, /^Different from the plan\./);
  });
});

test('a no-route refusal keeps its error body and carries a narration that stops before Braintree', async () => {
  await withHarness({}, async ({ post, calls }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'jpy-no-route',
      currency: 'JPY',
      paymentType: 'one_time',
      amount: '1000',
      expectedOutcome: 'approved',
      paymentMethodNonce: 'fake-valid-nonce-no-route',
    });

    assert.equal(response.status, 422);
    assert.equal(response.body.success, false);
    assert.equal(response.body.error.code, 'NO_ROUTE');
    assert.deepEqual(calls.sale, []);
    const steps = response.body.narration.steps;
    assert.deepEqual(steps.map((entry) => entry.key), ['details', 'one_time_token', 'routing', 'next']);
    assert.equal(steps.find((entry) => entry.key === 'routing').kind, 'error');
    assert.equal(response.text.includes('fake-valid-nonce-no-route'), false);
  });
});

test('a refusal with no nonce still carries a narration, and the request error body is otherwise unchanged', async () => {
  await withHarness({}, async ({ post, calls }) => {
    const response = await post('/payments/one-time', {
      scenarioId: 'gbp-one-time',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '21.00',
      expectedOutcome: 'approved',
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'PAYMENT_METHOD_REQUIRED');
    assert.match(response.body.error.message, /authorize/i);
    assert.equal(calls.sale.length, 0);
    const keys = response.body.narration.steps.map((entry) => entry.key);
    assert.deepEqual(keys, ['details', 'stopped', 'next']);
    assert.equal(response.body.narration.steps[1].business, response.body.error.message);
  });
});
