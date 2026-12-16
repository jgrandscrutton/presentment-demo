// Older storefront URLs that still work: the billing demo page at /basic and the paths that used to open it. Mounted at /.
const express = require('express');
const router = express.Router();

const BILLING_TYPES = ['subscription', 'recurring', 'unscheduled', 'installments', 'hybrid'];

// The billing demo page. A known ?type= picks its first tab; anything else starts on subscription.
router.get('/basic', (req, res) => {
  const type = BILLING_TYPES.includes(req.query.type) ? req.query.type : 'subscription';
  res.render('basic', { title: 'Braintree billing demo', storefrontPayment: true, initialBillingType: type });
});

// Each retired billing-type page opens /basic with its type selected. "bundled" was the old name for the hybrid type.
const RETIRED_BILLING_PAGES = { subscription: 'subscription', recurring: 'recurring', installments: 'installments', bundled: 'hybrid', unscheduled: 'unscheduled' };
for (const [route, type] of Object.entries(RETIRED_BILLING_PAGES)) {
  router.get(`/${route}`, (req, res) => res.redirect(`/basic?type=${type}`));
}
router.get('/success', (req, res) => res.redirect('/checkout/confirmation'));

module.exports = router;
