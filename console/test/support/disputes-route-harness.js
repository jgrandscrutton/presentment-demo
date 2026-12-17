'use strict';

// Harness for the Disputes route tests (disputes-*.test.js, not the browser
// disputes-client tests): stored root and webhook events, a fake catalogue, store and
// gateway, and a router driven without a server.

const { createDisputesRouter } = require('../../routes/disputes');
const { routeHandler } = require('./routes');

function rootEvent(overrides = {}) {
  return {
    id: 'root-event',
    type: 'transaction',
    gatewayMerchantId: 'gateway-demo',
    scenarioId: 'sandbox-dispute-usd',
    intent: { currency: 'USD', paymentType: 'one_time' },
    resolvedMerchantAccountId: 'usd-sales',
    responseMerchantAccountId: 'usd-sales',
    verified: true,
    braintreeId: 'txn-disputed',
    amount: '10.00',
    currency: 'USD',
    relatedEventId: null,
    ...overrides,
  };
}

function webhookEvent(overrides = {}) {
  return {
    id: 'webhook-event',
    type: 'webhook',
    gatewayMerchantId: 'gateway-demo',
    webhookKind: 'dispute_opened',
    webhookTimestamp: '2026-11-02T12:00:00.000Z',
    disputeId: 'dispute-demo',
    disputeStatus: 'open',
    disputeReason: 'fraud',
    relatedEventId: 'root-event',
    resolvedMerchantAccountId: 'usd-sales',
    responseMerchantAccountId: 'usd-sales',
    verified: true,
    braintreeId: 'txn-disputed',
    amount: '10.00',
    currency: 'USD',
    ...overrides,
  };
}

// A successful text evidence audit, as this app writes it after Braintree accepts evidence.
function evidenceAudit(overrides = {}) {
  return {
    id: 'evidence-audit',
    type: 'dispute_action',
    gatewayMerchantId: 'gateway-demo',
    action: 'evidence',
    outcome: 'succeeded',
    disputeId: 'dispute-demo',
    ...overrides,
  };
}

function fakeCatalog(overrides = {}) {
  const accounts = overrides.accounts || [{
    merchantAccountId: 'usd-sales',
    currency: 'USD',
    status: 'active',
    label: 'US Store',
  }];
  return {
    getState() {
      return {
        status: 'ok',
        gatewayMerchantId: 'gateway-demo',
        accounts,
        ...(overrides.state || {}),
      };
    },
    getMerchantAccountById(id) {
      return accounts.find((account) => account.merchantAccountId === id);
    },
  };
}

function fakeStore(events = [rootEvent(), webhookEvent()]) {
  const records = new Map(events.map((event) => [event.id, structuredClone(event)]));
  const appended = [];
  return {
    appended,
    get(id) {
      const value = records.get(id);
      return value ? structuredClone(value) : undefined;
    },
    list() {
      return [...records.values()].map((event) => structuredClone(event));
    },
    append(event) {
      const stored = { ...structuredClone(event), id: `audit-${appended.length + 1}` };
      appended.push(stored);
      records.set(stored.id, stored);
      return structuredClone(stored);
    },
    appendIfAbsent(event, isDuplicate) {
      const proposed = { ...structuredClone(event), id: `record-${records.size + 1}` };
      const duplicate = [...records.values()].some((candidate) => isDuplicate(structuredClone(candidate), structuredClone(proposed)));
      if (duplicate) return null;
      records.set(proposed.id, proposed);
      return structuredClone(proposed);
    },
  };
}

function fakeGateway(options = {}) {
  const calls = {
    find: [],
    accept: [],
    evidence: [],
    finalize: [],
  };
  let status = options.status || 'open';

  function currentDispute() {
    return {
      id: 'dispute-demo',
      status,
      kind: 'chargeback',
      reason: 'fraud',
      amountDisputed: '10.00',
      currencyIsoCode: options.currencyIsoCode || 'USD',
      merchantAccountId: options.merchantAccountId || 'usd-sales',
      transactionDetails: {
        id: options.transactionId || 'txn-disputed',
        merchantAccountId: options.merchantAccountId || 'usd-sales',
      },
      replyByDate: '2026-11-15',
      customer: { email: 'must-not-leak@example.test' },
    };
  }

  return {
    calls,
    async findDispute(request) {
      calls.find.push(structuredClone(request));
      if (options.findError) throw options.findError;
      return { success: true, dispute: currentDispute() };
    },
    async acceptDispute(request) {
      calls.accept.push(structuredClone(request));
      if (options.acceptError) throw options.acceptError;
      if (options.acceptFailure) return { success: false, message: 'Acceptance failed' };
      status = 'accepted';
      return { success: true, dispute: currentDispute() };
    },
    async addDisputeTextEvidence(request) {
      calls.evidence.push(structuredClone(request));
      if (options.evidenceError) throw options.evidenceError;
      if (options.evidenceFailure) return { success: false, message: 'Evidence failed' };
      return { success: true, evidence: { id: 'evidence-id', content: request.content } };
    },
    async finalizeDispute(request) {
      calls.finalize.push(structuredClone(request));
      if (options.finalizeError) throw options.finalizeError;
      if (options.finalizeFailure) return { success: false, message: 'Finalize failed' };
      status = 'disputed';
      return { success: true, dispute: currentDispute() };
    },
  };
}

function invoke(handler, request = {}) {
  return new Promise((resolve, reject) => {
    let sent = false;
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        sent = true;
        resolve({ status: this.statusCode, body: structuredClone(payload) });
        return this;
      },
      render(view, model) {
        sent = true;
        resolve({ status: this.statusCode, view, body: structuredClone(model) });
        return this;
      },
    };
    const req = { params: {}, query: {}, body: {}, ...request };
    Promise.resolve(handler(req, res, (error) => {
      if (error) reject(error);
      else reject(new Error('next() called without an error'));
    })).then(() => {
      if (!sent) reject(new Error('Route completed without a response'));
    }, reject);
  });
}

function harness(options = {}) {
  const store = options.store || fakeStore();
  const gateway = options.gateway || fakeGateway();
  const catalog = options.catalog || fakeCatalog();
  const errors = [];
  const router = createDisputesRouter({
    gatewayClient: gateway,
    catalogService: catalog,
    store,
    logger: { error(...args) { errors.push(args); } },
  });
  return {
    router,
    store,
    gateway,
    catalog,
    errors,
    page: (request) => invoke(routeHandler(router, 'get', '/'), request),
    status: (eventId = 'webhook-event') => invoke(
      routeHandler(router, 'get', '/:eventId/status'),
      { params: { eventId } }
    ),
    action: (action, body = {}, eventId = 'webhook-event') => invoke(
      routeHandler(router, 'post', '/:eventId/actions/:action'),
      { params: { eventId, action }, body }
    ),
  };
}

module.exports = {
  rootEvent,
  webhookEvent,
  evidenceAudit,
  fakeCatalog,
  fakeStore,
  fakeGateway,
  invoke,
  harness,
};
