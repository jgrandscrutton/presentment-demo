// The storefront's /api root: the Braintree webhook receiver, and the retired endpoints that answer 410. Mounted at /api.
// Built by app.js with the gateway, store and billing service, which it passes on to the webhook receiver.
const express = require('express');
const createWebhookRouter = require('./webhooks');

function createApiRouter({ gateway, store, billing }) {
  const router = express.Router();
  router.use('/webhooks', createWebhookRouter({ gateway, store, billing }));
  // Retired endpoints collected only an initial payment and did not persist billing consent.
  router.post(['/create-billing-plan', '/create-subscription', '/create-transaction'], (req, res) => {
    res.status(410).json({ error: 'Use the current storefront checkout or billing demo to create a persistent Braintree payment or billing agreement.' });
  });
  return router;
}

module.exports = createApiRouter;
