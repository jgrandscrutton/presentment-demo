// The storefront's /api root: the Braintree webhook receiver, and the retired endpoints that answer 410. Mounted at /api.
const express = require('express');
const router = express.Router();
router.use('/webhooks', require('./webhooks'));
// Retired endpoints collected only an initial payment and did not persist billing consent.
router.post(['/create-billing-plan', '/create-subscription', '/create-transaction'], (req, res) => {
  res.status(410).json({ error: 'Use the current storefront checkout or billing demo to create a persistent Braintree payment or billing agreement.' });
});
module.exports = router;
