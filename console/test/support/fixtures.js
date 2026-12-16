'use strict';

// Test-only stand-ins for the console's collaborators, shared by the route and host tests.

const express = require('express');

// A router that answers GET / with its label, so a test can tell which router served a request.
// POST /echo returns the parsed body, for tests of request handling that needs a body.
function sentinelRouter(label) {
  const router = express.Router();
  router.get('/', (req, res) => res.type('text/plain').send(label));
  router.post('/echo', (req, res) => res.json({ received: req.body }));
  return router;
}

// The event store that records nothing and lists nothing.
function emptyStore() {
  return { list: () => [], append() {}, appendIfAbsent() {}, get() {}, clear: () => 0 };
}

module.exports = { sentinelRouter, emptyStore };
