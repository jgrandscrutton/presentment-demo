'use strict';

// Webhook notification parsing and signature field checks
// (lib/braintree/webhooks.js).
// Shared fakes are in ./support/braintree-recording-gateway.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { IdentifierRequiredError } = require('../lib/braintree/errors');
const {
  createRecordingGateway,
  createValidatedClient,
} = require('./support/braintree-recording-gateway');

test('webhook parsing sends only the signed Braintree fields to the SDK parser', async () => {
  const notification = {
    kind: 'dispute_opened',
    timestamp: new Date('2026-11-02T10:00:00.000Z'),
    dispute: { id: 'dispute-demo' },
  };
  const recording = createRecordingGateway({ webhookParseResponse: notification });
  const client = createValidatedClient(recording.gateway);

  const parsed = await client.parseWebhookNotification({
    btSignature: ' public-key|signed-digest ',
    btPayload: ' signed-payload ',
  });

  assert.strictEqual(parsed, notification);
  assert.deepEqual(recording.calls.webhookParse, [[
    ' public-key|signed-digest ',
    ' signed-payload ',
  ]]);
});

test('webhook parsing rejects missing signature or payload before calling Braintree', async () => {
  for (const [identifierName, input] of [
    ['btSignature', { btSignature: ' ', btPayload: 'payload' }],
    ['btPayload', { btSignature: 'signature', btPayload: null }],
  ]) {
    const recording = createRecordingGateway();
    const client = createValidatedClient(recording.gateway);

    await assert.rejects(
      client.parseWebhookNotification(input),
      (error) =>
        error instanceof IdentifierRequiredError &&
        error.identifierName === identifierName
    );
    assert.deepEqual(recording.calls.webhookParse, []);
  }
});
