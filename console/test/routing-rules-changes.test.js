'use strict';

// Routing rules changes: how submitted routes are read, and the save and restore actions.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  catalogFixture,
  writerFixture,
  startRouter,
  hiddenCsrf,
  postForm,
  authenticate,
} = require('./support/routing-rules');
const {
  RESTORE_CONFIRMATION,
  assignmentsFromRequest,
} = require('../routes/routing-rules-changes');
const {
  createRoutingRulesRouter,
} = require('../routes/routing-rules');

test('submitted assignments are derived only from current catalog routes', () => {
  const state = catalogFixture().getState();
  const result = assignmentsFromRequest(state, {
    route_GBP_one_time: 'gbp-default',
    route_GBP_recurring: 'gbp-default',
    route_USD_one_time: 'usd-billing',
    route_USD_recurring: 'usd-sales',
    merchantId: 'browser-controlled',
    privateKey: 'must-be-ignored',
    route_EUR_one_time: 'unknown',
  });

  assert.deepEqual(result.assignments, [
    { currency: 'GBP', paymentType: 'one_time', merchantAccountId: 'gbp-default' },
    { currency: 'GBP', paymentType: 'recurring', merchantAccountId: 'gbp-default' },
    { currency: 'USD', paymentType: 'one_time', merchantAccountId: 'usd-billing' },
    { currency: 'USD', paymentType: 'recurring', merchantAccountId: 'usd-sales' },
  ]);
});

test('save requires authentication and CSRF, then passes only server-owned catalog authority', async (t) => {
  const service = catalogFixture();
  const writer = writerFixture();
  const router = createRoutingRulesRouter({
    catalogService: service,
    policyWriter: writer,
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);

  const unauthorized = await postForm(baseUrl, '/demo/routes/save', {});
  assert.equal(unauthorized.status, 401);
  assert.equal(writer.calls.save.length, 0);

  const cookie = await authenticate(baseUrl, 'correct-passcode');
  const editor = await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } });
  const editorHtml = await editor.text();
  const csrf = hiddenCsrf(editorHtml);

  const rejected = await postForm(
    baseUrl,
    '/demo/routes/save',
    { _csrf: 'wrong-token' },
    cookie
  );
  assert.equal(rejected.status, 403);
  assert.equal(writer.calls.save.length, 0);

  const saved = await postForm(
    baseUrl,
    '/demo/routes/save',
    {
      _csrf: csrf,
      route_GBP_one_time: 'gbp-default',
      route_GBP_recurring: 'gbp-default',
      route_USD_one_time: 'usd-billing',
      route_USD_recurring: 'usd-sales',
      merchantId: 'attacker-merchant',
      privateKey: 'attacker-secret',
    },
    cookie
  );
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.get('location'), '/demo/routes?notice=saved');
  assert.equal(writer.calls.save.length, 1);
  assert.equal(writer.calls.save[0].merchantId, 'gateway-current');
  assert.deepEqual(
    writer.calls.save[0].assignments.filter((item) => item.currency === 'USD'),
    [
      { currency: 'USD', paymentType: 'one_time', merchantAccountId: 'usd-billing' },
      { currency: 'USD', paymentType: 'recurring', merchantAccountId: 'usd-sales' },
    ]
  );
  assert.equal(
    Object.hasOwn(writer.calls.save[0], 'privateKey'),
    false
  );
  assert.equal(service.refreshCount, 1);
});

test('restore requires explicit confirmation and refreshes the server-owned merchant policy', async (t) => {
  const service = catalogFixture();
  const writer = writerFixture();
  const router = createRoutingRulesRouter({
    catalogService: service,
    policyWriter: writer,
    presenterPasscode: 'correct-passcode',
    sessionSecret: 'test-session-secret',
  });
  const baseUrl = await startRouter(t, router);
  const cookie = await authenticate(baseUrl, 'correct-passcode');
  const editor = await fetch(`${baseUrl}/demo/routes`, { headers: { cookie } });
  const csrf = hiddenCsrf(await editor.text());

  const unconfirmed = await postForm(
    baseUrl,
    '/demo/routes/restore',
    { _csrf: csrf },
    cookie
  );
  assert.equal(unconfirmed.status, 400);
  assert.equal(writer.calls.restore.length, 0);

  const restored = await postForm(
    baseUrl,
    '/demo/routes/restore',
    { _csrf: csrf, confirmRestore: RESTORE_CONFIRMATION },
    cookie
  );
  assert.equal(restored.status, 303);
  assert.equal(restored.headers.get('location'), '/demo/routes?notice=restored');
  assert.deepEqual(writer.calls.restore, [{ merchantId: 'gateway-current' }]);
  assert.equal(service.refreshCount, 1);
});
