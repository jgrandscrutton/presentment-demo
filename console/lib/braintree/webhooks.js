'use strict';

// Parses and verifies Braintree webhook notifications with the SDK, and builds
// signed sample notifications for the Sandbox webhook tools. Wired up by ./client.js.

const {
  requireOperation,
  requireSignedWebhookField,
} = require('./validation');

function createWebhookOperations({ gateway }) {
  async function parseWebhookNotification({ btSignature, btPayload } = {}) {
    const resolvedSignature = requireSignedWebhookField(
      btSignature,
      'btSignature',
      'Webhook notification parsing'
    );
    const resolvedPayload = requireSignedWebhookField(
      btPayload,
      'btPayload',
      'Webhook notification parsing'
    );
    const parse = requireOperation(
      'webhook notification parsing',
      gateway?.webhookNotification?.parse
    );

    return parse.call(
      gateway.webhookNotification,
      resolvedSignature,
      resolvedPayload
    );
  }

  /**
   * Builds a signed notification locally with the Braintree SDK (no network
   * call). The result is then parsed with parseWebhookNotification, so the
   * SDK's own signature check runs on it. Sample IDs never exist in Braintree.
   */
  function createSampleWebhookSignature({ kind, id } = {}) {
    const resolvedKind = requireSignedWebhookField(kind, 'kind', 'Sample webhook');
    const resolvedId = requireSignedWebhookField(id, 'id', 'Sample webhook');
    const sample = requireOperation(
      'sample webhook notification',
      gateway?.webhookTesting?.sampleNotification
    );
    const signed = sample.call(gateway.webhookTesting, resolvedKind, resolvedId);
    if (typeof signed?.bt_signature !== 'string' || typeof signed?.bt_payload !== 'string') {
      throw new TypeError('The Braintree SDK did not return a signed sample notification');
    }
    return { btSignature: signed.bt_signature, btPayload: signed.bt_payload };
  }

  return {
    createSampleWebhookSignature,
    parseWebhookNotification,
  };
}

module.exports = {
  createWebhookOperations,
};
