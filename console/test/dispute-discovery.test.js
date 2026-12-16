'use strict';

// Disputes API discovery, dispute authority and the dispute check and sample notifications.

const test = require('node:test');
const assert = require('node:assert/strict');

const { ApiProblem } = require('../lib/http');
const { createDisputeOperations } = require('../lib/braintree/disputes');
const { createWebhookOperations } = require('../lib/braintree/webhooks');
const { appendDisputeSearchResult, disputeSearchEvent } = require('../lib/disputes/discovery');
const { requireDisputeContext } = require('../lib/disputes/authority');
const {
  MAX_CHECKED_TRANSACTIONS,
  recentLinkedTransactions,
  runDisputeCheck,
  runSampleWebhook,
} = require('../lib/disputes/service');
const { disputeActivityRows } = require('../lib/webhooks/events');
const { createDisputesRouter } = require('../routes/disputes');

const GATEWAY = 'gateway-demo';

function rootEvent(index, overrides = {}) {
  return {
    id: `root-${index}`,
    type: 'transaction',
    gatewayMerchantId: GATEWAY,
    scenarioId: 'sandbox-dispute-usd',
    intent: { currency: 'USD', paymentType: 'one_time' },
    resolvedMerchantAccountId: 'usd-sales',
    responseMerchantAccountId: 'usd-sales',
    verified: true,
    braintreeId: `txn-${index}`,
    amount: '10.00',
    currency: 'USD',
    timestamp: `2026-11-02T10:${String(index).padStart(2, '0')}:00.000Z`,
    ...overrides,
  };
}

function fakeCatalog({ accounts } = {}) {
  const list = accounts || [
    { merchantAccountId: 'usd-sales', currency: 'USD', status: 'active', label: 'US Store' },
    { merchantAccountId: 'usd-paused', currency: 'USD', status: 'inactive', label: 'Paused' },
  ];
  return {
    getState: () => ({ status: 'ok', gatewayMerchantId: GATEWAY, accounts: list }),
    getMerchantAccountById: (id) => list.find((account) => account.merchantAccountId === id),
    getPublicMerchantAccounts: () => structuredClone(list),
    getMerchantAccounts: () => structuredClone(list),
    assertMerchantAccountId: (id) => {
      const found = list.find((account) => account.merchantAccountId === id);
      if (!found) throw new Error('unknown account');
      return found;
    },
  };
}

function fakeStore(events = []) {
  const records = events.map((event) => structuredClone(event));
  let counter = 0;
  return {
    records,
    list: () => structuredClone(records),
    get: (id) => {
      const found = records.find((event) => event.id === id);
      return found ? structuredClone(found) : undefined;
    },
    append(event) {
      counter += 1;
      const stored = { ...structuredClone(event), id: `stored-${counter}`, gatewayMerchantId: GATEWAY };
      records.push(stored);
      return structuredClone(stored);
    },
    appendIfAbsent(event, isDuplicate) {
      counter += 1;
      const proposed = { ...structuredClone(event), id: `stored-${counter}`, gatewayMerchantId: GATEWAY };
      if (records.some((candidate) => isDuplicate(structuredClone(candidate), structuredClone(proposed)))) {
        return null;
      }
      records.push(proposed);
      return structuredClone(proposed);
    },
  };
}

function disputeFor(transactionId, overrides = {}) {
  return {
    id: `dispute-${transactionId}`,
    status: 'open',
    kind: 'chargeback',
    reason: 'fraud',
    reasonCode: '10.4',
    amountDisputed: '10.00',
    currencyIsoCode: 'USD',
    merchantAccountId: 'usd-sales',
    transactionDetails: { id: transactionId, merchantAccountId: 'usd-sales' },
    receivedDate: '2026-11-02',
    replyByDate: '2026-11-20',
    ...overrides,
  };
}

// Fake SDK surface: searches, local signing and parsing, with optional failures.
// The client under test is the real wrapper set (dispute and webhook operations)
// over a fake SDK gateway, so the wrapper names are exercised too.
function fakeClient(options = {}) {
  const sdk = rawSdkGateway(options);
  const validateMerchantAccountId = (id) => {
    if (id !== 'usd-sales' && id !== 'usd-paused') throw new Error('unknown account');
    return { merchantAccountId: id };
  };
  return Object.freeze({
    ...createDisputeOperations({ gateway: sdk, validateMerchantAccountId }),
    ...createWebhookOperations({ gateway: sdk }),
    searches: sdk.searches,
    signed: sdk.signed,
  });
}

function rawSdkGateway({ disputes = {}, failing = new Set(), gate = null } = {}) {
  const searches = [];
  const signed = [];
  return {
    searches,
    signed,
    dispute: {
      search(builder, callback) {
        const criteria = {
          transactionId: () => ({ is: (value) => criteria.transactionId.value = value }),
          merchantAccountId: () => ({ in: (value) => criteria.merchantAccountId.value = value }),
        };
        builder(criteria);
        const transactionId = criteria.transactionId.value;
        const merchantAccountId = criteria.merchantAccountId.value?.[0];
        searches.push({ transactionId, merchantAccountId });
        const run = () => {
          if (failing.has(transactionId)) return callback(new Error('network down'));
          return callback(null, structuredClone(disputes[transactionId] || []));
        };
        if (gate) return gate.then(run);
        return run();
      },
    },
    webhookTesting: {
      sampleNotification(kind, id) {
        signed.push({ kind, id });
        return { bt_signature: `public|${kind}`, bt_payload: `${kind}|${id}` };
      },
    },
    webhookNotification: {
      parse(signature, payload) {
        const [kind, id] = payload.split('|');
        return Promise.resolve({
          kind,
          timestamp: '2026-11-02T12:00:00.000Z',
          dispute: kind.startsWith('dispute_')
            ? { id, status: 'open', reason: 'fraud', amount: '10.00', currencyIsoCode: 'USD', merchantAccountId: 'usd-sales', transaction: { id: 'txn-sample-only', merchantAccountId: 'usd-sales' } }
            : undefined,
          subscription: kind.startsWith('subscription_')
            ? { id, status: 'active', planId: 'plan', price: '5.00', balance: '0.00', merchantAccountId: 'usd-sales', transactions: [] }
            : undefined,
        });
      },
    },
  };
}

function operationsFor(client) {
  return client;
}

test('searchDisputes filters by one transaction and one merchant account and rejects a foreign dispute', async () => {
  const catalog = fakeCatalog();
  const client = fakeClient({ disputes: { 'txn-1': [disputeFor('txn-1')] } });
  const ops = operationsFor(client);
  const found = await ops.searchDisputes({ transactionId: ' txn-1 ', merchantAccountId: 'usd-sales' });
  assert.equal(found.length, 1);
  assert.deepEqual(client.searches, [{ transactionId: 'txn-1', merchantAccountId: 'usd-sales' }]);

  const foreign = fakeClient({ disputes: { 'txn-1': [disputeFor('txn-1', { merchantAccountId: 'usd-paused' })] } });
  await assert.rejects(
    operationsFor(foreign).searchDisputes({ transactionId: 'txn-1', merchantAccountId: 'usd-sales' }),
    /Braintree|belongs|merchant/i
  );

  const otherTransaction = fakeClient({ disputes: { 'txn-1': [disputeFor('txn-9')] } });
  await assert.rejects(
    operationsFor(otherTransaction).searchDisputes({ transactionId: 'txn-1', merchantAccountId: 'usd-sales' }),
    /another transaction/
  );
});

test('searchDisputes requires a transaction and a known merchant account before calling Braintree', async () => {
  const catalog = fakeCatalog();
  const client = fakeClient();
  const ops = operationsFor(client);
  await assert.rejects(ops.searchDisputes({ merchantAccountId: 'usd-sales' }));
  await assert.rejects(ops.searchDisputes({ transactionId: 'txn-1' }));
  await assert.rejects(ops.searchDisputes({ transactionId: 'txn-1', merchantAccountId: 'unknown' }));
  assert.deepEqual(client.searches, []);
});

test('recentLinkedTransactions takes the newest verified sales on active accounts, once each, up to the bound', () => {
  const events = [];
  for (let index = 1; index <= 12; index += 1) events.push(rootEvent(index));
  events.push(rootEvent(13, { braintreeId: 'txn-paused', responseMerchantAccountId: 'usd-paused', resolvedMerchantAccountId: 'usd-paused' }));
  events.push(rootEvent(14, { verified: false, braintreeId: 'txn-unverified' }));
  events.push(rootEvent(15, { gatewayMerchantId: 'old-gateway', braintreeId: 'txn-old' }));
  events.push(rootEvent(16, { id: 'follow-up', relatedEventId: 'root-1', braintreeId: 'txn-follow' }));
  events.push(rootEvent(17, { braintreeId: 'txn-1' }));
  const { candidates, inactiveAccounts } = recentLinkedTransactions({
    store: fakeStore(events),
    service: fakeCatalog(),
    gatewayMerchantId: GATEWAY,
  });
  assert.equal(candidates.length, MAX_CHECKED_TRANSACTIONS);
  assert.equal(MAX_CHECKED_TRANSACTIONS, 10);
  assert.equal(candidates[0].transactionId, 'txn-1', 'newest first and no duplicate of txn-1');
  assert.equal(inactiveAccounts, 1);
  assert.equal(candidates.some((candidate) => candidate.transactionId === 'txn-unverified'), false);
  assert.equal(candidates.some((candidate) => candidate.transactionId === 'txn-old'), false);
});

test('a check records a Disputes API dispute as linked, and the normal authority accepts it', async () => {
  const catalog = fakeCatalog();
  const store = fakeStore([rootEvent(1)]);
  const client = fakeClient({ disputes: { 'txn-1': [disputeFor('txn-1')] } });
  const result = await runDisputeCheck({
    gateway: () => client,
    catalog: () => catalog,
    store,
    logger: { error() {} },
  });
  assert.deepEqual(
    { checkedTransactions: result.checkedTransactions, found: result.found, recorded: result.recorded, failedSearches: result.failedSearches },
    { checkedTransactions: 1, found: 1, recorded: 1, failedSearches: 0 }
  );
  const stored = store.records.find((event) => event.type === 'dispute_search');
  assert.equal(stored.source, 'disputes_api');
  assert.equal(stored.verified, true);
  assert.equal(stored.relatedEventId, 'root-1');
  assert.equal(stored.disputeId, 'dispute-txn-1');

  const context = requireDisputeContext(stored.id, catalog, store);
  assert.equal(context.disputeId, 'dispute-txn-1');
  assert.equal(context.transactionId, 'txn-1');

  const rows = disputeActivityRows(store.list(), GATEWAY);
  assert.equal(rows[0].source, 'disputes_api');
  assert.equal(rows[0].linked, true);
  assert.equal(rows[0].actionable, true);
});

test('a dispute found with a different merchant account is recorded read-only', () => {
  const store = fakeStore([rootEvent(1)]);
  const event = disputeSearchEvent({
    dispute: disputeFor('txn-1', { merchantAccountId: 'usd-paused' }),
    root: rootEvent(1),
    gatewayMerchantId: GATEWAY,
  });
  assert.equal(event.verified, false);
  store.append(event);
  const stored = store.records.find((candidate) => candidate.type === 'dispute_search');
  assert.throws(
    () => requireDisputeContext(stored.id, fakeCatalog(), store),
    (error) => error instanceof ApiProblem && error.code === 'UNLINKED_DISPUTE_READ_ONLY'
  );
});

test('repeated checks record each dispute status once and count the rest as found', async () => {
  const catalog = fakeCatalog();
  const store = fakeStore([rootEvent(1)]);
  const client = fakeClient({ disputes: { 'txn-1': [disputeFor('txn-1')] } });
  const deps = { gateway: () => client, catalog: () => catalog, store, logger: { error() {} } };
  await runDisputeCheck(deps);
  const second = await runDisputeCheck(deps);
  assert.equal(second.found, 1);
  assert.equal(second.recorded, 0);
  assert.equal(store.records.filter((event) => event.type === 'dispute_search').length, 1);
});

test('a check whose every search fails returns a Braintree error and records nothing', async () => {
  const catalog = fakeCatalog();
  const store = fakeStore([rootEvent(1), rootEvent(2)]);
  const client = fakeClient({ failing: new Set(['txn-1', 'txn-2']) });
  await assert.rejects(
    runDisputeCheck({ gateway: () => client, catalog: () => catalog, store, logger: { error() {} } }),
    (error) => error instanceof ApiProblem && error.code === 'BRAINTREE_DISPUTE_SEARCH_FAILED' && error.status === 502
  );
  assert.equal(store.records.filter((event) => event.type === 'dispute_search').length, 0);
});

test('a partly failing check counts the failed searches and keeps the rest', async () => {
  const catalog = fakeCatalog();
  const store = fakeStore([rootEvent(1), rootEvent(2)]);
  const client = fakeClient({
    failing: new Set(['txn-2']),
    disputes: { 'txn-1': [disputeFor('txn-1')] },
  });
  const result = await runDisputeCheck({ gateway: () => client, catalog: () => catalog, store, logger: { error() {} } });
  assert.equal(result.failedSearches, 1);
  assert.equal(result.recorded, 1);
});

test('the disputes check route refuses a second check while one is running', async () => {
  const catalog = fakeCatalog();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const client = fakeClient({ gate, disputes: { 'txn-1': [] } });
  const store = fakeStore([rootEvent(1)]);
  const router = createDisputesRouter({
    gatewayClient: client,
    catalogService: catalog,
    store,
    logger: { error() {} },
  });
  const layer = router.stack.find((candidate) => candidate.route?.path === '/check' && candidate.route.methods.post);
  const handler = layer.route.stack[0].handle;
  const invoke = () => new Promise((resolve) => {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); return this; },
    };
    Promise.resolve(handler({}, response)).catch(() => {});
  });

  const first = invoke();
  const second = await invoke();
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'DISPUTE_CHECK_IN_PROGRESS');
  release();
  const firstResult = await first;
  assert.equal(firstResult.status, 200);
  assert.equal(firstResult.body.success, true);
});

test('a sample notification is signed locally, parsed, recorded as a sample and never actionable', async () => {
  const catalog = fakeCatalog();
  const store = fakeStore([]);
  const client = fakeClient();
  const result = await runSampleWebhook({
    gateway: () => client,
    catalog: () => catalog,
    store,
    kind: 'dispute_opened',
    randomHex: () => 'abcd1234',
  });
  assert.equal(result.sample, true);
  assert.equal(result.recorded, true);
  assert.equal(result.sampleId, 'sample-dispute-abcd1234');
  assert.deepEqual(client.signed, [{ kind: 'dispute_opened', id: 'sample-dispute-abcd1234' }]);

  const stored = store.records.find((event) => event.type === 'webhook');
  assert.equal(stored.sample, true);
  assert.equal(stored.verified, false);
  const row = disputeActivityRows(store.list(), GATEWAY)[0];
  assert.equal(row.source, 'sample');
  assert.equal(row.sample, true);
  assert.equal(row.actionable, false);

  assert.throws(
    () => requireDisputeContext(stored.id, catalog, store),
    (error) => error instanceof ApiProblem && error.code === 'SAMPLE_DISPUTE_READ_ONLY' && error.status === 409
  );
  assert.throws(
    () => requireDisputeContext(stored.id, catalog, store),
    (error) => !/signed locally/.test(error.message) && /made for the demonstration/.test(error.message)
  );
});

test('a sample subscription notification uses a subscription sample ID and rejects unknown kinds', async () => {
  const catalog = fakeCatalog();
  const store = fakeStore([]);
  const client = fakeClient();
  const result = await runSampleWebhook({
    gateway: () => client,
    catalog: () => catalog,
    store,
    kind: 'subscription_went_past_due',
    randomHex: () => '0f0f0f0f',
  });
  assert.equal(result.sampleId, 'sample-subscription-0f0f0f0f');
  await assert.rejects(
    runSampleWebhook({ gateway: () => client, catalog: () => catalog, store, kind: 'check' }),
    (error) => error instanceof ApiProblem && error.code === 'SAMPLE_KIND_UNSUPPORTED' && error.status === 400
  );
});

test('the sample route returns the recorded sample (the console guard covers /demo)', async () => {
  const catalog = fakeCatalog();
  const store = fakeStore([]);
  const router = createDisputesRouter({
    gatewayClient: fakeClient(),
    catalogService: catalog,
    store,
    logger: { error() {} },
  });
  const layer = router.stack.find((candidate) => candidate.route?.path === '/sample-webhook' && candidate.route.methods.post);
  const handler = layer.route.stack[0].handle;
  const body = await new Promise((resolve) => {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, payload }); return this; },
    };
    handler({ body: { kind: 'dispute_won' } }, response);
  });
  assert.equal(body.status, 200);
  assert.equal(body.payload.kind, 'dispute_won');
  assert.equal(body.payload.sample, true);
});

test('the webhook operations sign samples with the SDK sample builder and parse them through the SDK', async () => {
  const client = rawSdkGateway();
  const ops = createWebhookOperations({ gateway: client });
  const signed = ops.createSampleWebhookSignature({ kind: 'dispute_lost', id: 'sample-dispute-1' });
  assert.deepEqual(signed, { btSignature: 'public|dispute_lost', btPayload: 'dispute_lost|sample-dispute-1' });
  const parsed = await ops.parseWebhookNotification(signed);
  assert.equal(parsed.kind, 'dispute_lost');
  assert.throws(() => ops.createSampleWebhookSignature({ kind: '', id: 'x' }));
});

test('disputeSearchEvent keeps a sale-level link and never stores the raw search request', () => {
  const event = disputeSearchEvent({ dispute: disputeFor('txn-1'), root: rootEvent(1), gatewayMerchantId: GATEWAY });
  assert.equal(event.verified, true);
  assert.deepEqual(event.request, { source: 'disputes_api', transactionIdFilter: true });
  assert.equal(appendDisputeSearchResult(fakeStore([]), { dispute: { id: '' }, root: rootEvent(1), gatewayMerchantId: GATEWAY }), null);
});

test('a check reports new disputes apart from status updates on disputes already in the inbox', async () => {
  const catalog = fakeCatalog();
  const store = fakeStore([rootEvent(1), rootEvent(2)]);
  const deps = (client) => ({ gateway: () => client, catalog: () => catalog, store, logger: { error() {} } });

  const first = await runDisputeCheck(deps(fakeClient({ disputes: { 'txn-1': [disputeFor('txn-1')] } })));
  assert.equal(first.newDisputes, 1);
  assert.equal(first.statusUpdates, 0);

  // The first dispute moves to won, and a second dispute appears on another sale.
  const second = await runDisputeCheck(deps(fakeClient({
    disputes: {
      'txn-1': [disputeFor('txn-1', { status: 'won' })],
      'txn-2': [disputeFor('txn-2')],
    },
  })));
  assert.equal(second.found, 2);
  assert.equal(second.recorded, 2);
  assert.equal(second.newDisputes, 1, 'the new case is counted as new');
  assert.equal(second.statusUpdates, 1, 'the changed case is counted as a status update');
});

test('a sample dispute is shown in the home currency, not the SDK fixture currency', async () => {
  const catalog = fakeCatalog({
    accounts: [
      {
        merchantAccountId: 'gbp-sales',
        currency: 'GBP',
        status: 'active',
        label: 'UK Store',
        paymentTypes: ['one_time'],
        assignmentState: 'assigned',
        routingReasons: { one_time: 'Matched by test policy' },
        isDefault: true,
        threeDSecurePolicy: 'optional',
      },
    ],
  });
  const store = fakeStore([]);
  await runSampleWebhook({
    gateway: () => fakeClient(),
    catalog: () => catalog,
    store,
    kind: 'dispute_opened',
    randomHex: () => 'home0001',
  });
  const stored = store.records.find((event) => event.type === 'webhook');
  assert.equal(stored.currency, 'GBP');
  assert.equal(disputeActivityRows(store.list(), GATEWAY)[0].currency, 'GBP');
});
