'use strict';

// Shared Braintree fakes for the console/test/braintree-*.test.js files: a recording
// SDK gateway, a mutable merchant account catalog and a client wired to both.

const { createGatewayClient } = require('../../lib/braintree/gateway');
const { MerchantAccountNotFoundError } = require('../../lib/catalog/errors');

function createRecordingGateway({
  clientTokenResponse = { clientToken: 'generated-client-token' },
  saleResponse = { success: true },
  findResponse = { id: 'txn-demo', merchantAccountId: 'vmUSD' },
  captureResponse = {
    success: true,
    transaction: { id: 'txn-demo', merchantAccountId: 'vmUSD' },
  },
  voidResponse = {
    success: true,
    transaction: { id: 'txn-demo', merchantAccountId: 'vmUSD' },
  },
  settleResponse = { id: 'txn-demo', status: 'settled', merchantAccountId: 'vmUSD' },
  refundResponse = {
    success: true,
    transaction: { id: 'refund-demo', merchantAccountId: 'vmUSD' },
  },
  customerCreateResponse = {
    success: true,
    customer: {
      id: 'demo-customer',
      creditCards: [{
        token: 'vault-token-secret',
        default: true,
        last4: '1111',
        cardType: 'Visa',
        verification: {
          status: 'verified',
          merchantAccountId: 'vmUSD',
          currencyIsoCode: 'USD',
        },
      }],
    },
  },
  customerFindResponse = {
    id: 'demo-customer',
    creditCards: [],
  },
  paymentMethodNonceResponse = {
    type: 'CreditCard',
    details: { cardType: 'Visa', lastFour: '1111' },
  },
  subscriptionCreateResponse = {
    success: true,
    subscription: {
      id: 'subscription-demo',
      merchantAccountId: 'vmUSD',
      planId: 'plan-usd',
      transactions: [],
    },
  },
  subscriptionFindResponse = {
    id: 'subscription-demo',
    merchantAccountId: 'vmUSD',
    planId: 'plan-usd',
    transactions: [],
  },
  subscriptionCancelResponse = {
    success: true,
    subscription: {
      id: 'subscription-demo',
      merchantAccountId: 'vmUSD',
      planId: 'plan-usd',
      status: 'Canceled',
      transactions: [],
    },
  },
  webhookParseResponse = {
    kind: 'dispute_opened',
    timestamp: new Date('2026-11-02T10:00:00.000Z'),
    dispute: { id: 'dispute-demo' },
  },
  disputeFindResponse = {
    success: true,
    dispute: {
      id: 'dispute-demo',
      status: 'open',
      merchantAccountId: 'vmUSD',
      transactionDetails: { id: 'txn-demo' },
    },
  },
  disputeAcceptResponse = {
    success: true,
    dispute: {
      id: 'dispute-demo',
      status: 'accepted',
      merchantAccountId: 'vmUSD',
      transactionDetails: { id: 'txn-demo' },
    },
  },
  disputeEvidenceResponse = {
    success: true,
    evidence: { id: 'evidence-demo' },
  },
  disputeFinalizeResponse = { success: true },
} = {}) {
  const calls = {
    clientToken: [],
    sale: [],
    find: [],
    capture: [],
    void: [],
    settle: [],
    refund: [],
    customerCreate: [],
    customerFind: [],
    paymentMethodNonceFind: [],
    subscriptionCreate: [],
    subscriptionFind: [],
    subscriptionCancel: [],
    webhookParse: [],
    disputeFind: [],
    disputeAccept: [],
    disputeEvidence: [],
    disputeFinalize: [],
  };

  return {
    calls,
    gateway: {
      clientToken: {
        async generate(request) {
          calls.clientToken.push(structuredClone(request));
          return clientTokenResponse;
        },
      },
      transaction: {
        async sale(request) {
          calls.sale.push(structuredClone(request));
          return saleResponse;
        },
        async find(transactionId) {
          calls.find.push(transactionId);
          return findResponse;
        },
        async submitForSettlement(...args) {
          calls.capture.push(structuredClone(args));
          return captureResponse;
        },
        async void(transactionId) {
          calls.void.push(transactionId);
          return voidResponse;
        },
        async refund(transactionId, options) {
          calls.refund.push([transactionId, structuredClone(options)]);
          return refundResponse;
        },
      },
      testing: {
        async settle(transactionId) {
          calls.settle.push(transactionId);
          return settleResponse;
        },
      },
      customer: {
        async create(request) {
          calls.customerCreate.push(structuredClone(request));
          return customerCreateResponse;
        },
        async find(customerId) {
          calls.customerFind.push(customerId);
          return customerFindResponse;
        },
      },
      paymentMethodNonce: {
        async find(nonce) {
          calls.paymentMethodNonceFind.push(nonce);
          return paymentMethodNonceResponse;
        },
      },
      subscription: {
        async create(request) {
          calls.subscriptionCreate.push(structuredClone(request));
          return subscriptionCreateResponse;
        },
        async find(subscriptionId) {
          calls.subscriptionFind.push(subscriptionId);
          return subscriptionFindResponse;
        },
        async cancel(subscriptionId) {
          calls.subscriptionCancel.push(subscriptionId);
          return subscriptionCancelResponse;
        },
      },
      webhookNotification: {
        async parse(btSignature, btPayload) {
          calls.webhookParse.push([btSignature, btPayload]);
          return webhookParseResponse;
        },
      },
      dispute: {
        async find(disputeId) {
          calls.disputeFind.push(disputeId);
          return disputeFindResponse;
        },
        async accept(disputeId) {
          calls.disputeAccept.push(disputeId);
          return disputeAcceptResponse;
        },
        async addTextEvidence(disputeId, evidence) {
          calls.disputeEvidence.push([disputeId, structuredClone(evidence)]);
          return disputeEvidenceResponse;
        },
        async finalize(disputeId) {
          calls.disputeFinalize.push(disputeId);
          return disputeFinalizeResponse;
        },
      },
    },
  };
}

function createMutableCatalog(initialAccounts = [
  ['paypal', 'active'],
  ['paypal2', 'active'],
  ['vmUSD', 'active'],
  ['vmUSD2', 'active'],
]) {
  let accounts = new Map(initialAccounts);
  return {
    replace(nextAccounts) {
      accounts = new Map(nextAccounts);
    },
    assertMerchantAccountId(merchantAccountId) {
      if (accounts.get(merchantAccountId) !== 'active') {
        throw new MerchantAccountNotFoundError(merchantAccountId);
      }
      return merchantAccountId;
    },
  };
}

function createValidatedClient(gateway, catalogService = createMutableCatalog()) {
  return createGatewayClient(gateway, { catalogService });
}

module.exports = {
  createMutableCatalog,
  createRecordingGateway,
  createValidatedClient,
};
