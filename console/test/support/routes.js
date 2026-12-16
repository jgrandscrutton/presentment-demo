'use strict';

// Test-only access to a registered Express route, so a test can call its final handler
// directly without starting a server.

const assert = require('node:assert/strict');

function findRoute(router, method, routePath) {
  return router.stack.find(
    (candidate) => candidate.route?.path === routePath && candidate.route.methods[method]
  );
}

function hasRoute(router, method, routePath) {
  return Boolean(findRoute(router, method, routePath));
}

function routeHandler(router, method, routePath) {
  const layer = findRoute(router, method, routePath);
  assert.ok(layer, `${method.toUpperCase()} ${routePath} route was not registered`);
  return layer.route.stack.at(-1).handle;
}

module.exports = { hasRoute, routeHandler };
