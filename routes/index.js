const express = require('express');
const router = express.Router();

router.get('/', (req, res) => {
  // Home has its own Pay Later banner, so it gets no site-wide strip.
  res.render('home', { title: 'Home', hidePayLaterStrip: true });
});

module.exports = router;
