'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { createRoutingDemoApp } = require('..');

function sentinelRouter(label) {
  const router = express.Router();
  router.get('/', (req, res) => res.type('text/plain').send(label));
  return router;
}

function sentinelRouters() {
  return {
    demoLog: sentinelRouter('log'),
    demoDisputes: sentinelRouter('disputes'),
    demoPreflight: sentinelRouter('preflight'),
    demoRoutes: sentinelRouter('routes'),
    demoReports: sentinelRouter('reports'),
    demo: sentinelRouter('demo'),
    demoOperations: sentinelRouter('operations'),
    demoRecurringApi: sentinelRouter('recurring'),
    demoApi: sentinelRouter('api'),
  };
}

function fakeCatalog() {
  return {
    getState: () => ({
      status: 'ok',
      gatewayMerchantId: 'gateway-test',
      discoveredAt: '2026-12-01T09:00:00.000Z',
      accounts: [
        { status: 'active', currency: 'GBP' },
        { status: 'active', currency: 'EUR' },
      ],
    }),
  };
}

function fakeStore(events = []) {
  return {
    append: () => {},
    appendIfAbsent: () => {},
    list: () => events,
  };
}

async function withHost(options, run) {
  const host = express();
  host.use(createRoutingDemoApp(options));
  host.get('/shop', (req, res) => res.type('text/plain').send('host page'));
  host.get('/api/webhooks/activity', (req, res) => res.json({ host: true }));
  const server = await new Promise((resolve) => {
    const listening = host.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run((path, init) => fetch(base + path, init));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('specific console routers are mounted ahead of the general /demo and /api/demo routers', () => {
  const routers = sentinelRouters();
  const app = createRoutingDemoApp({ routers });
  const indexOf = (router) => app.router.stack.findIndex((layer) => layer.handle === router);

  for (const key of ['demoLog', 'demoDisputes', 'demoPreflight', 'demoRoutes', 'demoReports']) {
    assert.notEqual(indexOf(routers[key]), -1, `${key} should be mounted`);
    assert.ok(indexOf(routers[key]) < indexOf(routers.demo), `${key} must precede /demo`);
  }
  for (const key of ['demoOperations', 'demoRecurringApi']) {
    assert.notEqual(indexOf(routers[key]), -1, `${key} should be mounted`);
    assert.ok(indexOf(routers[key]) < indexOf(routers.demoApi), `${key} must precede /api/demo`);
  }

  const disputesLayer = app.router.stack[indexOf(routers.demoDisputes)];
  const demoLayer = app.router.stack[indexOf(routers.demo)];
  assert.equal(disputesLayer.matchers[0]('/demo/disputes')?.path, '/demo/disputes');
  assert.equal(demoLayer.matchers[0]('/demo/disputes')?.path, '/demo');
});

test('console pages reach their own routers and unknown console paths end with a 404', async () => {
  await withHost({ routers: sentinelRouters(), store: fakeStore() }, async (request) => {
    for (const [path, label] of [
      ['/demo', 'demo'],
      ['/demo/log', 'log'],
      ['/demo/disputes', 'disputes'],
      ['/demo/preflight', 'preflight'],
      ['/demo/routes', 'routes'],
    ]) {
      const response = await request(path);
      assert.equal(response.status, 200, path);
      assert.equal(await response.text(), label, path);
    }

    const page = await request('/demo/not-a-page');
    assert.equal(page.status, 404);
    assert.equal(await page.text(), 'Page not found.');

    const api = await request('/api/demo/not-an-endpoint', { method: 'POST' });
    assert.equal(api.status, 404);
    assert.deepEqual(await api.json(), { success: false, error: 'API endpoint not found.' });
  });
});

test('requests outside the console namespaces fall through to the host application', async () => {
  await withHost({ routers: sentinelRouters(), store: fakeStore() }, async (request) => {
    const shop = await request('/shop');
    assert.equal(shop.status, 200);
    assert.equal(await shop.text(), 'host page');

    const hostActivity = await request('/api/webhooks/activity');
    assert.deepEqual(await hostActivity.json(), { host: true });
  });
});

test('the console serves its own webhook feed but never a webhook receiver', async () => {
  const store = fakeStore([]);
  await withHost(
    {
      routers: sentinelRouters(),
      store,
      getAdditionalActivity: () => [{ id: 'host-1', type: 'subscription_charged_successfully', timestamp: '2026-12-01T10:00:00.000Z' }],
    },
    async (request) => {
      const activity = await request('/api/demo/webhooks/activity');
      assert.equal(activity.status, 200);
      const body = await activity.json();
      assert.equal(body.success, true);
      assert.deepEqual(body.events.map((event) => event.id), ['host-1']);

      const receiver = await request('/api/demo/webhooks/braintree', { method: 'POST' });
      assert.equal(receiver.status, 404);
    }
  );
});

test('health reports discovery state from the injected catalog', async () => {
  await withHost(
    { routers: sentinelRouters(), store: fakeStore(), catalogService: fakeCatalog() },
    async (request) => {
      const response = await request('/health');
      assert.equal(response.status, 200);
      const health = await response.json();
      assert.equal(health.checks.merchantAccountDiscovery, 'ok');
      assert.equal(health.activeMerchantAccounts, 2);
      assert.deepEqual(health.currencies, ['EUR', 'GBP']);
    }
  );
});

test('console static assets are served without shadowing /demo', async () => {
  await withHost({ routers: sentinelRouters(), store: fakeStore() }, async (request) => {
    const stylesheet = await request('/css/console/base.css');
    assert.equal(stylesheet.status, 200);
    assert.match(stylesheet.headers.get('content-type'), /text\/css/);

    const demo = await request('/demo', { redirect: 'manual' });
    assert.equal(demo.status, 200, '/demo must not be redirected by the static handler');
  });
});
