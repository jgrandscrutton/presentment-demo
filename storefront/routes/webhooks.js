// Braintree's webhook receiver for the storefront (/api/webhooks). Checks the signature, applies the notification once, and keeps a short activity feed.
// Built by routes/api.js with the gateway, store and billing service that app.js passes in.
const express = require('express');
const { createHash } = require('node:crypto');

function createWebhookRouter({ gateway, store, billing }) {
  const router = express.Router();
  // A notification already applied is answered with 200 and not applied twice; one still in progress gets 503.
  router.post('/braintree', async (req, res) => {
    if (typeof req.body.bt_signature !== 'string' || typeof req.body.bt_payload !== 'string') return res.status(400).send('A signed Braintree notification is required.');
    let notification;
    try { notification = await gateway.webhookNotification.parse(req.body.bt_signature, req.body.bt_payload); }
    catch { return res.status(400).send('Invalid Braintree signature.'); }
    const id = createHash('sha256').update(req.body.bt_payload).digest('hex');
    const operation = `webhook:${id}`;
    if (store.operation(operation)?.state === 'succeeded') return res.sendStatus(200);
    if (!store.claim(operation, true)) return res.sendStatus(503);
    try {
      await billing.webhook(notification);
      const timestamp = new Date(notification.timestamp || Date.now()).toISOString();
      store.put('webhook', id, '', { id, type: notification.kind, timestamp, receivedAt: new Date(timestamp).toLocaleString('en-GB', { timeZone: 'Europe/London' }), data: { verified: true, kind: notification.kind } });
      store.finish(operation, 'succeeded');
      res.sendStatus(200);
    } catch { store.finish(operation, 'declined'); res.sendStatus(503); }
  });
  router.get('/activity', (req, res) => {
    const events = store.list('webhook').sort((left, right) => right.timestamp.localeCompare(left.timestamp)).slice(0, 50);
    res.set('Cache-Control', 'no-store').json({ events, count: events.length });
  });
  return router;
}

module.exports = createWebhookRouter;
