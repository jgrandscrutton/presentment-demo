'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createViewEngine } = require('../view-engine');

const {
  buildPreflightViewModel,
  createDemoPreflightRouter,
  webhookConfiguration,
} = require('../routes/demo-preflight');

const ROOT = path.join(__dirname, '..');
const handlebars = createViewEngine();

function catalogState(overrides = {}) {
  return {
    status: 'ok',
    gatewayMerchantId: 'gateway-sandbox',
    discoveredAt: '2026-11-17T10:30:00.000Z',
    error: null,
    policyStatus: 'applied',
    warnings: [{
      code: 'POLICY_FALLBACK',
      message: 'A safe automatic assignment remains in use.',
    }],
    accounts: [
      {
        merchantAccountId: 'cad-main',
        label: 'Canada routing',
        currency: 'CAD',
        status: 'active',
        isDefault: true,
        paymentTypes: ['one_time', 'recurring'],
        paymentMethods: ['card', 'paypal'],
        threeDSecurePolicy: 'required',
      },
      {
        merchantAccountId: 'eur-recurring',
        label: 'Europe recurring',
        currency: 'EUR',
        status: 'active',
        isDefault: false,
        paymentTypes: ['recurring'],
        paymentMethods: ['card'],
        threeDSecurePolicy: 'optional',
      },
      {
        merchantAccountId: 'usd-inactive',
        label: 'Old US account',
        currency: 'USD',
        status: 'inactive',
        isDefault: false,
        paymentTypes: [],
        paymentMethods: [],
      },
    ],
    planDiscovery: {
      status: 'ok',
      discoveredAt: '2026-11-17T10:30:00.000Z',
      error: null,
    },
    plans: [{ id: 'cad-monthly', name: 'CAD monthly', currency: 'CAD' }],
    ...overrides,
  };
}

function catalogService(initialState = catalogState(), refreshState = initialState) {
  const calls = { getState: 0, refresh: 0 };
  return {
    calls,
    getState() {
      calls.getState += 1;
      return structuredClone(initialState);
    },
    async refresh() {
      calls.refresh += 1;
      return structuredClone(refreshState);
    },
  };
}

function eventStore(events = []) {
  return {
    list() {
      return structuredClone(events);
    },
  };
}

function webhookEvents() {
  return [
    {
      id: 'old-webhook',
      type: 'webhook',
      timestamp: '2026-11-16T09:00:00.000Z',
      webhookKind: 'subscription_charged_successfully',
      verified: true,
      relatedEventId: 'subscription-event',
    },
    { id: 'transaction', type: 'transaction', timestamp: '2026-11-17T09:10:00.000Z' },
    {
      id: 'latest-webhook',
      type: 'webhook',
      timestamp: '2026-11-17T09:15:00.000Z',
      webhookTimestamp: '2026-11-17T09:14:58.000Z',
      webhookKind: 'dispute_opened',
      verified: true,
      relatedEventId: 'transaction',
      request: { btSignature: 'must-not-render' },
      response: { customerEmail: 'must-not-render@example.test' },
    },
  ];
}

function routeHandler(router, method, routePath) {
  const layer = router.stack.find(
    (candidate) => candidate.route?.path === routePath && candidate.route.methods[method]
  );
  assert.ok(layer, `${method.toUpperCase()} ${routePath} route was not registered`);
  return layer.route.stack.at(-1).handle;
}

function invoke(handler, request = {}) {
  return new Promise((resolve, reject) => {
    let sent = false;
    const headers = {};
    const response = {
      statusCode: 200,
      set(name, value) {
        headers[name] = value;
        return this;
      },
      status(value) {
        this.statusCode = value;
        return this;
      },
      render(view, model) {
        sent = true;
        resolve({
          status: this.statusCode,
          headers,
          view,
          model: structuredClone(model),
        });
        return this;
      },
      redirect(status, location) {
        sent = true;
        resolve({ status, headers, location });
        return this;
      },
    };

    Promise.resolve(handler(request, response, (error) => {
      reject(error || new Error('next() called without an error'));
    })).then(() => {
      if (!sent) reject(new Error('Route completed without a response'));
    }, reject);
  });
}

test('preflight model projects discovery, routing, plan, and latest webhook evidence', () => {
  const service = catalogService();
  const model = buildPreflightViewModel({
    service,
    store: eventStore(webhookEvents()),
    environment: {},
  });

  assert.equal(service.calls.getState, 1);
  assert.equal(service.calls.refresh, 0);
  assert.equal(model.catalogStatus, 'ok');
  assert.equal(model.accountCount, 3);
  assert.equal(model.activeAccountCount, 2);
  assert.equal(model.warnings.length, 1);
  assert.deepEqual(
    model.accounts.map((account) => ({
      id: account.merchantAccountId,
      route: account.routeLabel,
      methods: account.methodLabel,
      threeDSecure: account.threeDSecureLabel,
    })),
    [
      {
        id: 'cad-main',
        route: 'One-time · Recurring',
        methods: 'Card · PayPal',
        threeDSecure: 'Required',
      },
      {
        id: 'eur-recurring',
        route: 'Recurring',
        methods: 'Card',
        threeDSecure: 'Optional',
      },
      {
        id: 'usd-inactive',
        route: 'Not used for payments yet',
        methods: 'None switched on',
        threeDSecure: 'Not configured',
      },
    ]
  );
  assert.deepEqual(
    model.planCoverage.map(({ currency, planCount, available }) => ({
      currency,
      planCount,
      available,
    })),
    [
      { currency: 'CAD', planCount: 1, available: true },
      { currency: 'EUR', planCount: 0, available: false },
    ]
  );
  assert.equal(model.planDiscoveryLabel, 'Plan gaps found');
  assert.equal(model.webhook.state, 'unconfigured');
  assert.equal(model.latestWebhook.kindLabel, 'Dispute Opened');
  assert.equal(model.latestWebhook.receiverLabel, 'Recorded in this demo\'s history');
  assert.equal(model.latestWebhook.linked, true);
  assert.doesNotMatch(JSON.stringify(model.latestWebhook), /btSignature|customerEmail/);
});

test('webhook readiness never upgrades configured input into a reachability claim', () => {
  const missing = webhookConfiguration({});
  assert.equal(missing.state, 'unconfigured');
  assert.match(missing.technicalDetail, /WEBHOOK_PUBLIC_URL is not set/);
  assert.doesNotMatch(missing.label, /WEBHOOK_PUBLIC_URL/);

  const configured = webhookConfiguration({
    WEBHOOK_PUBLIC_URL: 'https://demo-tunnel.example/api/webhooks/braintree',
  });
  assert.equal(configured.state, 'unconfirmed');
  assert.match(configured.label, /not yet confirmed/);
  assert.doesNotMatch(configured.label, /WEBHOOK_PUBLIC_URL/);
  assert.match(configured.technicalDetail, /does not call it/);
  assert.doesNotMatch(configured.label + configured.technicalDetail, /reachable|reached|delivered/i);

  const invalid = webhookConfiguration({
    WEBHOOK_PUBLIC_URL: 'http://demo-tunnel.example/api/webhooks/braintree',
  });
  assert.equal(invalid.state, 'misconfigured');
  assert.doesNotMatch(invalid.label, /WEBHOOK_PUBLIC_URL/);
  assert.doesNotMatch(invalid.label + invalid.technicalDetail, /reachable|reached|delivered|does not call/i);

  const localOnly = webhookConfiguration({
    WEBHOOK_PUBLIC_URL: 'https://localhost/api/webhooks/braintree',
  });
  assert.equal(localOnly.state, 'misconfigured');
});

test('the reset confirmation text uses the AA success text token, and the glyph colour stays on the base token', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'console', 'preflight.css'), 'utf8');
  const rule = css.match(/\.preflight-reset-status\[data-state="success"\]\s*\{([^}]*)\}/);
  assert.ok(rule, 'the success state rule should exist');
  assert.match(rule[1], /color:\s*var\(--color-success-text\);/);
  assert.doesNotMatch(rule[1], /var\(--color-success\)/);
});

test('a locally signed sample notification never counts as the receiver evidence', () => {
  const events = webhookEvents();
  const real = events.at(-1);
  events.push({ ...real, sample: true, webhookKind: 'sample_only', verified: false, relatedEventId: undefined });
  const model = buildPreflightViewModel({
    service: catalogService(),
    store: eventStore(events),
    environment: {},
  });
  assert.equal(model.latestWebhook.kindLabel, 'Dispute Opened', 'the real delivery stays visible after a sample');
  assert.equal(model.latestWebhook.receiverLabel, 'Recorded in this demo\'s history');
  assert.doesNotMatch(JSON.stringify(model.latestWebhook), /Sample/);

  const sampleOnly = buildPreflightViewModel({
    service: catalogService(),
    store: eventStore([{ ...real, sample: true }]),
    environment: {},
  });
  assert.equal(sampleOnly.latestWebhook, null);
});

test('an unverified webhook relationship is not presented as linked proof', () => {
  const events = webhookEvents();
  events.at(-1).verified = false;
  const model = buildPreflightViewModel({
    service: catalogService(),
    store: eventStore(events),
    environment: {},
  });

  assert.equal(model.latestWebhook.linked, false);
  assert.equal(model.latestWebhook.linkedClass, 'is-warning');
  assert.equal(model.latestWebhook.linkedLabel, 'Not linked to a verified payment');
});

test('preflight template renders safe evidence and only a read-only refresh control', async () => {
  const state = catalogState({
    warnings: [{ code: 'WARNING', message: '<img src=x onerror=alert(1)>' }],
    accounts: [
      {
        ...catalogState().accounts[0],
        label: '<script>alert(1)</script>',
      },
    ],
  });
  const model = buildPreflightViewModel({
    service: catalogService(state),
    store: eventStore(webhookEvents()),
    environment: {},
  });
  const html = await handlebars.render(
    path.join(ROOT, 'views', 'demo-preflight.hbs'),
    model
  );

  assert.match(html, /<h1 id="page-title">Readiness check<\/h1>/);
  assert.match(html, /Readiness at a glance/);
  assert.match(html, /Accounts, payment methods and 3D Secure/);
  assert.match(html, /Card 3D Secure/);
  assert.match(html, /Subscription plan coverage/);
  assert.match(html, /Latest notification received/);
  assert.match(html, /Recorded in this demo/);
  assert.match(html, /Linked to a verified payment/);
  assert.match(html, /We never assume notifications can reach this demo/);
  assert.match(html, /Read-only: reloads accounts and plans from Braintree\. Creates nothing\./);
  assert.match(html, /action="\/demo\/preflight\/refresh" method="post"/);
  assert.equal((html.match(/<form\b/g) || []).length, 1);
  assert.equal((html.match(/<input\b/g) || []).length, 1, 'only the reset confirmation checkbox is an input');
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src&#x3D;x onerror&#x3D;alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(html, /must-not-render/);
  assert.doesNotMatch(html, /paymentMethodNonce|transactionId|customerId/);
});

test('default GET reads the local snapshot and makes no refresh or gateway call', async () => {
  const service = catalogService();
  const unexpectedGatewayAccess = [];
  const guardedService = new Proxy(service, {
    get(target, property, receiver) {
      if (!['getState', 'refresh', 'calls'].includes(property)) {
        unexpectedGatewayAccess.push(property);
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const router = createDemoPreflightRouter({
    catalogService: guardedService,
    store: eventStore(webhookEvents()),
    environment: {},
  });

  const response = await invoke(routeHandler(router, 'get', '/'));
  assert.equal(response.status, 200);
  assert.equal(response.view, 'demo-preflight');
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(service.calls.getState, 1);
  assert.equal(service.calls.refresh, 0);
  assert.deepEqual(unexpectedGatewayAccess, []);
});

test('explicit refresh posts, calls only catalogService.refresh, and redirects to a read-only GET', async () => {
  const service = catalogService();
  const accessed = [];
  const guardedService = new Proxy(service, {
    get(target, property, receiver) {
      accessed.push(property);
      return Reflect.get(target, property, receiver);
    },
  });
  const router = createDemoPreflightRouter({
    catalogService: guardedService,
    store: eventStore(webhookEvents()),
    environment: {},
  });

  const response = await invoke(routeHandler(router, 'post', '/refresh'), { body: {} });
  assert.equal(response.status, 303);
  assert.equal(response.location, '/demo/preflight?refresh=ok');
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(service.calls.refresh, 1);
  assert.equal(service.calls.getState, 0);
  assert.deepEqual(accessed, ['refresh']);

  const shown = await invoke(routeHandler(router, 'get', '/'), { query: { refresh: 'ok' } });
  assert.equal(shown.status, 200);
  assert.equal(shown.view, 'demo-preflight');
  assert.equal(shown.model.refreshResult.succeeded, true);
  assert.match(shown.model.refreshResult.message, /Nothing in Braintree was created or changed/);
});

test('a plain GET shows no refresh result, and unknown refresh codes are ignored', async () => {
  const service = catalogService();
  const router = createDemoPreflightRouter({
    catalogService: service,
    store: eventStore(),
    environment: {},
  });

  const plain = await invoke(routeHandler(router, 'get', '/'), { query: {} });
  assert.equal(plain.model.refreshResult, null);

  const forged = await invoke(routeHandler(router, 'get', '/'), {
    query: { refresh: '<script>alert(1)</script>' },
  });
  assert.equal(forged.model.refreshResult, null);
  assert.equal(service.calls.refresh, 0);
});

test('failed and rejected refreshes redirect with an explicit outcome', async (t) => {
  await t.test('failed catalog state', async () => {
    const failedState = catalogState({
      status: 'failed',
      error: { message: 'Discovery unavailable.' },
      accounts: [],
      plans: [],
      planDiscovery: { status: 'not_run', discoveredAt: null, error: null },
    });
    const service = catalogService(failedState, failedState);
    const router = createDemoPreflightRouter({
      catalogService: service,
      store: eventStore(),
      environment: {},
    });

    const response = await invoke(routeHandler(router, 'post', '/refresh'));
    assert.equal(response.status, 303);
    assert.equal(response.location, '/demo/preflight?refresh=failed');

    const shown = await invoke(routeHandler(router, 'get', '/'), { query: { refresh: 'failed' } });
    assert.equal(shown.model.catalogAvailable, false);
    assert.match(shown.model.refreshResult.message, /No payment, customer/);
  });

  await t.test('refresh exception', async () => {
    const service = catalogService();
    service.refresh = async () => {
      service.calls.refresh += 1;
      throw new Error('secret SDK diagnostic');
    };
    const router = createDemoPreflightRouter({
      catalogService: service,
      store: eventStore(),
      environment: {},
    });

    const response = await invoke(routeHandler(router, 'post', '/refresh'));
    assert.equal(response.status, 303);
    assert.equal(response.location, '/demo/preflight?refresh=error');
    assert.doesNotMatch(response.location, /secret SDK diagnostic/);

    const shown = await invoke(routeHandler(router, 'get', '/'), { query: { refresh: 'error' } });
    assert.equal(shown.model.refreshResult.succeeded, false);
    assert.match(shown.model.refreshResult.message, /failed safely/);
    assert.doesNotMatch(JSON.stringify(shown.model), /secret SDK diagnostic/);
  });
});

test('all demo views share the console header, which links to the readiness check', () => {
  const header = fs.readFileSync(path.join(ROOT, 'views', 'partials', 'console', 'header.hbs'), 'utf8');
  assert.match(header, /href="\/demo\/preflight"/);
  for (const name of ['demo.hbs', 'demo-log.hbs', 'demo-disputes.hbs', 'demo-preflight.hbs', 'demo-routes.hbs']) {
    const source = fs.readFileSync(path.join(ROOT, 'views', name), 'utf8');
    assert.match(source, /\{\{> console\/header /, name);
  }
});

// Business-visible text only: technical-only elements and attributes removed.
function businessText(html) {
  return html
    .replace(/<(\w+)[^>]*data-audience="technical"[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<[^>]+>/g, ' ');
}

test('readiness Business view uses plain words and keeps env vars, codes and IDs to technical markup', async () => {
  const model = buildPreflightViewModel({
    service: catalogService(catalogState({ plans: [] })),
    store: eventStore(webhookEvents()),
    environment: {},
  });
  const html = await handlebars.render(
    path.join(ROOT, 'views', 'demo-preflight.hbs'),
    model
  );
  const visible = businessText(html);

  assert.doesNotMatch(visible, /WEBHOOK_PUBLIC_URL|DEMO_PRESENTER_PASSCODE/);
  assert.doesNotMatch(visible, /catalog|overlay|route matrix|asynchronous|policy status|gateway merchant|policy account/i);
  assert.doesNotMatch(visible, /\b[A-Z]{4,}_[A-Z_]+\b/);
  assert.doesNotMatch(visible, /cad-main|eur-recurring/);
  assert.match(html, /<div data-audience="technical"><dt>Gateway merchant ID<\/dt>/);
  assert.match(html, /<p data-audience="technical"><code>WEBHOOK_PUBLIC_URL is not set/);
  assert.match(html, /<code data-audience="technical">cad-main<\/code>/);
});

test('the Reset demo section is wired to the local reset endpoint with a visible confirm step', async () => {
  const model = buildPreflightViewModel({
    service: catalogService(),
    store: eventStore(webhookEvents()),
    environment: {},
  });
  const html = await handlebars.render(
    path.join(ROOT, 'views', 'demo-preflight.hbs'),
    model
  );
  const visible = businessText(html);

  assert.match(html, /<section class="preflight-reset" id="reset-demo"/);
  assert.match(visible, /Reset demo/);
  assert.match(visible, /clears only this demo's local activity history/);
  assert.match(visible, /does not change anything in Braintree/);
  assert.match(visible, /does not undo routing changes/);
  assert.match(html, /<input type="checkbox" id="presenter-reset-confirm">/);
  assert.match(html, /id="presenter-reset-button" type="button" disabled/);
  assert.match(html, /data-reset-endpoint="\/demo\/log\/reset"/);
  assert.match(html, /data-reset-confirmation="clear-local-demo-events"/);
  assert.match(html, /data-reset-scope="local_event_store"/);
  assert.match(html, /Routing changes stay until you <a href="\/demo\/routes#restore">restore starting routing<\/a> \(sign in with the presenter passcode first\)\./);
  assert.doesNotMatch(html, /<a class="secondary-button" href="\/demo\/routes">/);
  assert.match(visible, /restore starting routing\s+\(sign in with the presenter passcode first\)/);
  assert.match(html, /<script src="\/scripts\/presenter-reset\.js"><\/script>/);
  assert.match(html, /<code>X-Demo-Reset-Confirmation: clear-local-demo-events<\/code>/);
});

test('the readiness check words routing set-up with the same labels as the other pages', () => {
  const labelFor = (policyStatus) => buildPreflightViewModel({
    service: catalogService(),
    store: eventStore([]),
    environment: {},
    stateOverride: catalogState({ policyStatus }),
  }).readiness.checks.find((check) => check.label === 'Routing set-up').stateLabel;

  assert.equal(labelFor('applied'), 'Your routing rules are in use');
  assert.equal(labelFor('none'), 'Automatic routing only');
  assert.equal(labelFor('not_loaded'), 'Automatic routing only');
  assert.equal(labelFor('rejected'), 'Routing rules need review');
  assert.equal(labelFor('ignored'), 'Routing rules need review');
});
