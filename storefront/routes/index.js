// The storefront home page. Mounted at /.
const express = require('express');
const devices = require('../../data/devices');
const { fixedPlans } = require('../../data/plans');

const router = express.Router();

// The four devices the home page features, in the order they are shown.
const FEATURED_DEVICE_IDS = ['iphone-16-pro', 'samsung-s25-ultra', 'google-pixel-9-pro', 'nothing-phone-3'];

router.get('/', (req, res) => {
  const featuredDevices = FEATURED_DEVICE_IDS
    .map(id => devices.find(device => device.id === id))
    .filter(Boolean)
    .map(device => ({ ...device, upfrontPrice: device.storage[0].upfrontPrice }));

  // The hero badge quotes the cheapest fixed plan.
  const lowestMonthlyPrice = Math.min(...fixedPlans.map(plan => plan.baseMonthlyPrice));

  res.render('home', { title: 'Home', featuredDevices, fixedPlans, lowestMonthlyPrice });
});

module.exports = router;
