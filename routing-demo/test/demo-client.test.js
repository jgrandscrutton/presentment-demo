'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  add(value) {
    this.values.add(value);
  }

  remove(value) {
    this.values.delete(value);
  }

  toggle(value, force) {
    const enabled = force === undefined ? !this.values.has(value) : force;
    if (enabled) this.values.add(value);
    else this.values.delete(value);
    return enabled;
  }
}

class FakeElement {
  constructor(value = '') {
    this.value = value;
    this.dataset = {};
    this.classList = new FakeClassList();
    this.listeners = new Map();
    this.attributes = new Map();
    this.children = [];
    this.disabled = false;
    this.hidden = false;
    this.open = false;
    this.textContent = '';
    this.className = '';
    this.href = '';
  }

  // Like a browser, every listener for a type runs, in registration order.
  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) || [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }

  async dispatch(type) {
    for (const handler of this.listeners.get(type) || []) {
      await handler({
        preventDefault() {},
        target: this,
        currentTarget: this,
      });
    }
  }

  append(...children) {
    for (const child of children) if (child && typeof child === 'object') child.parentNode = this;
    this.children.push(...children);
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }

  focus() {
    this.focusCount = (this.focusCount || 0) + 1;
  }

  replaceChildren(...children) {
    for (const child of this.children) if (child && typeof child === 'object') child.parentNode = null;
    for (const child of children) if (child && typeof child === 'object') child.parentNode = this;
    this.children = children;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  reportValidity() {
    return true;
  }
}

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return structuredClone(body);
    },
  };
}

// The style.label values the PayPal SDK accepts. Any other value makes Buttons() throw.
const PAYPAL_STYLE_LABELS = ['paypal', 'checkout', 'buynow', 'pay', 'installment', 'subscribe', 'donate'];

function createClientHarness(paymentOutcome = 'route-mismatch', options = {}) {
  const ids = [
    'demo-payment-form',
    'scenario-id',
    'payment-type-one-time',
    'payment-type-recurring',
    'preset-summary',
    'preset-chip',
    'currency',
    'transaction-mode',
    'expected-outcome',
    'recurring-model',
    'recurring-options',
    'plan-field',
    'plan-id',
    'plan-availability',
    'merchant-managed-copy',
    'braintree-subscription-copy',
    'recurring-availability',
    'amount',
    'currency-prefix',
    'demo-rate',
    'sandbox-outcome-notice',
    'preview-route',
    'run-payment',
    'run-payment-label',
    'pay-step-copy',
    'payment-method-chooser',
    'payment-method-card',
    'payment-method-paypal',
    'payment-method-card-option',
    'payment-method-paypal-option',
    'payment-method-availability',
    'card-fields',
    'sandbox-card-hint',
    'dispute-card-hint',
    'three-d-secure-panel',
    'three-d-secure-policy-badge',
    'three-d-secure-policy-copy',
    'three-d-secure-optional-control',
    'three-d-secure-enabled',
    'three-d-secure-scenarios',
    'three-d-secure-card-number',
    'three-d-secure-status',
    'three-d-secure-raw-status',
    'three-d-secure-raw-status-code',
    'paypal-fields',
    'paypal-button',
    'paypal-paylater-button',
    'paypal-messages',
    'three-d-secure-raw-proof-row',
    'three-d-secure-raw-proof',
    'paypal-flow-copy',
    'checkout-status',
    'recurring-notice',
    'recurring-notice-copy',
    'no-route-notice',
    'recurring-actions',
    'recurring-action-status',
    'run-next-cycle',
    'run-vault-one-time',
    'refresh-subscription',
    'cancel-subscription',
    'inspector-state',
    'inspector-state-glyph',
    'intent-summary',
    'account-summary',
    'route-reason',
    'trace-count',
    'decision-trace',
    'request-json',
    'result-details',
    'result-json',
    'verification-card',
    'verification-icon',
    'verification-title',
    'verification-copy',
    'payment-narration',
    'narration-steps',
    'three-d-secure-proof',
    'three-d-secure-policy-proof',
    'three-d-secure-scope-proof',
    'three-d-secure-status-proof',
    'liability-shift-possible-proof',
    'liability-shifted-proof',
    'recurring-proof',
    'recurring-model-proof',
    'transaction-source-proof',
    'control-panel-link',
    'expected-returned',
    'expected-returned-summary',
    'expected-returned-rows',
    'next-step',
    'next-step-copy',
    'next-step-link',
    'route-reason-detail',
    'account-id-proof',
    'copy-status',
    'copy-standard-card',
    'copy-dispute-card',
    'copy-three-d-secure-card',
    'standard-card-number',
    'dispute-card-number',
    'presenter-notes',
    'presenter-notes-close',
    'transaction-source-code',
    'fraud-card-hint',
    'fraud-card-number',
    'copy-fraud-card',
    'regulation-environment-copy',
    'three-d-secure-exemption-control',
    'three-d-secure-exemption',
    'three-d-secure-exemption-limit',
    'card-proof',
    'card-proof-fraud',
    'card-proof-device',
    'card-proof-network-token',
    'card-proof-stored',
    'card-proof-postal',
    'card-proof-street',
    'card-proof-security-code',
    'card-proof-tool',
    'card-proof-risk-score',
    'card-proof-reasons',
    'card-proof-network-transaction-id',
    'card-proof-stored-code',
    'next-step-secondary-link',
    'recurring-next-link',
    'vault-check-proof-row',
    'vault-check-proof',
    'exemption-proof-row',
    'exemption-proof',
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, new FakeElement()]));
  const createdElements = [];
  // The runner's home one-time preset, rendered on the form by the server.
  elements['demo-payment-form'].dataset.homeHref = '/demo/payments?preset=gbp-one-time';
  // The PayPal Pay Later button and message start hidden, as the markup has them.
  elements['paypal-paylater-button'].hidden = true;
  elements['paypal-messages'].hidden = true;
  // The server sets this only on Sandbox. Tests can model a non-Sandbox console with ''.
  elements['demo-payment-form'].dataset.buyerCountry = options.buyerCountry ?? 'GB';
  // The real select's options carry the card labels; the script rewrites them for PayPal.
  elements['expected-outcome'].options = [
    Object.assign(new FakeElement('approved'), { textContent: 'Approved' }),
    Object.assign(new FakeElement('processor_declined'), { textContent: 'Declined by the bank' }),
    Object.assign(new FakeElement('gateway_rejected'), { textContent: 'Rejected by Braintree' }),
  ];
  elements['presenter-notes'].hidden = true;
  // "How this payment ran" starts hidden, as the markup has it, until a run.
  elements['payment-narration'].hidden = true;
  elements['scenario-id'].value = 'gbp-one-time';
  elements['payment-type-one-time'].value = 'one_time';
  elements['payment-type-one-time'].checked = true;
  elements['payment-type-recurring'].value = 'recurring';
  elements.currency.value = 'GBP';
  elements['transaction-mode'].value = 'submit_for_settlement';
  elements['expected-outcome'].value = 'approved';
  elements['recurring-model'].value = 'merchant_managed';
  elements['recurring-model'].options = [new FakeElement('merchant_managed'), new FakeElement('braintree_subscription')];
  elements['payment-method-card'].checked = true;
  elements['payment-method-paypal'].checked = false;
  elements['three-d-secure-enabled'].checked = true;
  elements.amount.value = '10.00';
  const threeDSecureScenarioOptions = [
    new FakeElement('frictionless'),
    new FakeElement('challenge'),
    new FakeElement('failed'),
  ];
  threeDSecureScenarioOptions[0].checked = true;
  elements.currency.options = [
    {
      value: 'GBP',
      dataset: {
        symbol: '£',
        minimum: '0.01',
        maximum: '1999.99',
        step: '0.01',
        demoAmount: '10.00',
        demoRate: '1 GBP = 1 GBP',
        processorDeclinedAmount: '2001.00',
        gatewayRejectedAmount: '5001.00',
        lowValueExemptionLimit: options.lowValueExemptionLimit,
      },
    },
    {
      value: 'JPY',
      dataset: {
        symbol: '¥',
        minimum: '1',
        maximum: '1999',
        step: '1',
        demoAmount: '237',
        demoRate: '1 GBP = 191 JPY',
        processorDeclinedAmount: '2001',
        gatewayRejectedAmount: '5001',
      },
    },
  ];
  const planPlaceholder = new FakeElement('');
  planPlaceholder.textContent = 'Select a discovered plan';
  const configuredPlans = options.planOptions === undefined
    ? [
        {
          id: 'gbp-monthly',
          currency: 'GBP',
          price: '10.00',
          label: 'GBP Monthly · 10.00 GBP · every 1 month',
        },
      ]
    : options.planOptions;
  const planElements = configuredPlans.map((plan) => {
    const option = new FakeElement(plan.id);
    option.dataset.currency = plan.currency;
    option.dataset.price = plan.price || '';
    option.textContent = plan.label || plan.id;
    return option;
  });
  elements['plan-id'].options = [planPlaceholder, ...planElements];
  elements['plan-id'].value = '';

  const route = {
    matched: true,
    intent: { currency: 'GBP', paymentType: 'one_time' },
    account: {
      key: 'gbp',
      label: 'UK Store – GBP',
      merchantAccountId: 'paypal2',
      paymentMethods: options.paymentMethods || ['card', 'paypal'],
      threeDSecurePolicy: options.threeDSecurePolicy || 'optional',
    },
    reason: 'GBP one-time payments use paypal2.',
    trace: [],
  };
  const safeRequest = {
    scenarioId: 'gbp-one-time',
    currency: 'GBP',
    paymentType: 'one_time',
    paymentMethod: 'card',
    transactionMode: 'submit_for_settlement',
    expectedOutcome: 'approved',
  };
  function routeFor(body = {}, paymentType = body?.paymentType || 'one_time') {
    const currency = body?.currency || 'GBP';
    const recurring = paymentType === 'recurring';
    return {
      matched: true,
      intent: { currency, paymentType },
      account: {
        key: recurring ? `${currency.toLowerCase()}-billing` : `${currency.toLowerCase()}-sale`,
        label: recurring ? `${currency} recurring account` : `${currency} one-time account`,
        merchantAccountId: recurring ? `${currency.toLowerCase()}-recurring` : 'paypal2',
        paymentMethods: options.paymentMethods || ['card', 'paypal'],
        threeDSecurePolicy: options.threeDSecurePolicy || 'optional',
      },
      reason: recurring
        ? `${currency} recurring billing uses its recurring route.`
        : `${currency} one-time payments use their purchase route.`,
      trace: [],
    };
  }

  function safeRequestFor(body = {}) {
    return {
      scenarioId: body.scenarioId || 'manual',
      currency: body.currency || 'GBP',
      paymentType: body.paymentType || 'one_time',
      paymentMethod: body.paymentMethod || 'card',
      transactionMode: body.transactionMode || 'submit_for_settlement',
      expectedOutcome: body.expectedOutcome || 'approved',
      ...(body.amount ? { amount: body.amount } : {}),
      ...(body.recurringModel ? { recurringModel: body.recurringModel } : {}),
      ...(body.planId ? { planId: body.planId } : {}),
    };
  }

  function threeDSecureVerificationFor(body = {}) {
    const policy = options.threeDSecurePolicy || 'optional';
    const applicable = body?.paymentMethod !== 'paypal';
    const nonce = body?.paymentMethodNonce || body?.nonce;
    const performed = applicable && nonce === 'three-d-secure-upgraded-reference';
    const required = applicable && policy === 'required';
    // A bank check that ran without a challenge and did not move liability (options.bankCheckWithoutLiability).
    const liabilityMoved = !options.bankCheckWithoutLiability;
    return {
      policy,
      applicable,
      required,
      performed,
      status: performed
        ? liabilityMoved ? 'authenticate_successful' : 'authenticate_frictionless_failed'
        : null,
      liabilityShiftPossible: performed ? liabilityMoved : null,
      liabilityShifted: performed ? liabilityMoved : null,
      passed: !applicable || !required || performed,
      explanation: !applicable
        ? '3D Secure does not apply to PayPal.'
        : performed
          ? 'Braintree verified the upgraded card nonce and liability shift.'
          : 'Optional authentication was not performed.',
    };
  }

  function vaultSetupThreeDSecureVerificationFor(body = {}) {
    return {
      ...threeDSecureVerificationFor(body),
      evidenceScope: 'vault_setup',
      transactionAuthenticated: false,
    };
  }

  function unauthenticatedTransactionThreeDSecureVerificationFor(
    body = {},
    evidenceScope
  ) {
    const verification = threeDSecureVerificationFor(body);
    return {
      ...verification,
      performed: false,
      status: null,
      liabilityShiftPossible: null,
      liabilityShifted: null,
      passed: !verification.applicable || !verification.required,
      evidenceScope,
      transactionAuthenticated: false,
      explanation: 'No transaction-level 3D Secure authentication was recorded.',
    };
  }

  const calls = {
    dataCollectorCreates: [],
    dataCollectorTeardowns: 0,
    tokenizeOptions: [],
    preview: 0,
    token: 0,
    payment: 0,
    recurringStart: 0,
    nextCycle: 0,
    vaultOneTime: 0,
    subscriptionStatus: 0,
    subscriptionCancel: 0,
    hostedFields: 0,
    clientCreates: [],
    hostedFieldsCreates: [],
    threeDSecureCreates: [],
    threeDSecureVerifications: [],
    threeDSecureLookupCompletes: 0,
    threeDSecureTeardowns: 0,
    paypalCheckout: 0,
    paypalSdkLoads: 0,
    paypalLoadOptions: [],
    paypalButtons: 0,
    paypalRenders: 0,
    paypalCreates: [],
    paypalTokenizes: 0,
    paypalTeardowns: 0,
    paypalButtonCloses: 0,
    paypalButtonConfig: null,
    paypalButtonConfigs: [],
    paypalPayLaterRenders: 0,
    paypalRenderSelectors: [],
    paypalMessageConfigs: [],
    paypalMessageRenders: [],
    confirmations: [],
    refresh: 0,
    reload: 0,
    requests: [],
  };
  let recurringVaultThreeDSecureVerification = null;

  function catalogUnavailableResponse() {
    return response(503, {
      success: false,
      error: {
        code: 'CATALOG_UNAVAILABLE',
        message: 'Merchant account discovery is unavailable.',
      },
    });
  }

  async function fetch(url, request = {}) {
    const body = typeof request.body === 'string' ? JSON.parse(request.body) : null;
    calls.requests.push({ url, method: request.method || 'GET', body });
    if (url === '/api/demo/route-preview') {
      calls.preview += 1;
      if (options.catalogUnavailableAt === 'preview') {
        return catalogUnavailableResponse();
      }
      return response(200, {
        success: true,
        request: safeRequestFor(body),
        route: options.unmatchedRoute
          ? {
              matched: false,
              intent: { currency: body?.currency || 'CHF', paymentType: 'one_time' },
              account: null,
              reason: 'No merchant account takes this currency.',
              trace: options.trace || [],
            }
          : { ...routeFor(body), trace: options.trace || [] },
      });
    }
    if (url === '/api/demo/client-token') {
      calls.token += 1;
      if (options.catalogUnavailableAt === 'token') {
        return catalogUnavailableResponse();
      }
      if (
        options.paypalOneTimeTokenFails &&
        body?.paymentType === 'one_time' &&
        body?.paymentMethod === 'paypal'
      ) {
        return response(422, {
          success: false,
          error: { code: 'CLIENT_TOKEN_REJECTED', message: 'Braintree did not issue a client token.' },
        });
      }
      return response(200, {
        success: true,
        clientToken: 'test-client-authorization',
        request: safeRequestFor(body),
        route: options.tokenRoute
          ? options.tokenRoute(routeFor(body), body)
          : routeFor(body),
      });
    }
    if (url === '/api/demo/catalog/refresh') {
      calls.refresh += 1;
      if (options.refreshOutcome === 'unavailable') {
        return response(503, {
          success: false,
          error: {
            code: 'CATALOG_UNAVAILABLE',
            message: 'Fresh discovery failed; the prior catalog was discarded.',
          },
          catalog: { status: 'failed' },
        });
      }
      if (options.refreshOutcome === 'network-error') {
        throw new Error('connection closed');
      }
      return response(200, { success: true, status: 'ok' });
    }
    if (url === '/api/demo/recurring/start') {
      calls.recurringStart += 1;
      if (options.recurringStartFailure) {
        return response(422, options.recurringStartFailure);
      }
      const recurringModel = body?.recurringModel || 'merchant_managed';
      const recurringRoute = routeFor(body, 'recurring');
      const vaultThreeDSecureVerification =
        vaultSetupThreeDSecureVerificationFor(body);
      recurringVaultThreeDSecureVerification = vaultThreeDSecureVerification;
      const shared = {
        success: true,
        request: safeRequestFor(body),
        route: recurringRoute,
        verification: {
          passed: true,
          explanation: 'The recurring result matches the resolved account.',
        },
        threeDSecureVerification: recurringModel === 'braintree_subscription'
          ? unauthenticatedTransactionThreeDSecureVerificationFor(
              body,
              'subscription_transaction'
            )
          : vaultThreeDSecureVerification,
        auditEventId: recurringModel === 'braintree_subscription'
          ? 'subscription-event-1'
          : 'recurring-event-1',
        recurringModel,
        audit: { persisted: true },
      };
      if (recurringModel === 'braintree_subscription') {
        return response(200, {
          ...shared,
          subscription: {
            status: 'Active',
            nextBillingDate: '2026-11-27',
          },
          transactionSource: null,
          scheduleOwner: 'braintree',
          vaultThreeDSecureVerification,
        });
      }
      return response(200, {
        ...shared,
        braintreeResult: {
          transaction: {
            id: 'recurring-transaction-1',
            merchantAccountId: recurringRoute.account.merchantAccountId,
            status: 'submitted_for_settlement',
          },
        },
        transactionSource: 'recurring_first',
      });
    }

    const nextCycleMatch = url.match(
      /^\/api\/demo\/recurring\/events\/([^/]+)\/next-cycle$/
    );
    if (nextCycleMatch) {
      calls.nextCycle += 1;
      return response(200, {
        success: true,
        route: routeFor({ currency: 'GBP' }, 'recurring'),
        verification: { passed: true, explanation: 'Recurring route verified.' },
        threeDSecureVerification:
          recurringVaultThreeDSecureVerification ||
          vaultSetupThreeDSecureVerificationFor({ paymentMethod: 'card' }),
        braintreeResult: { transaction: { status: 'submitted_for_settlement' } },
        recurringModel: 'merchant_managed',
        transactionSource: 'recurring',
      });
    }

    const vaultOneTimeMatch = url.match(
      /^\/api\/demo\/recurring\/events\/([^/]+)\/one-time$/
    );
    if (vaultOneTimeMatch) {
      calls.vaultOneTime += 1;
      // The server refuses a saved PayPal one-time charge that arrives without device data.
      if (options.vaultOneTimeNeedsDeviceData && !body?.deviceData) {
        return response(422, {
          success: false,
          error: {
            code: 'PAYPAL_VAULT_ONE_TIME_UNSUPPORTED',
            message: 'This demo does not run a non-recurring PayPal vault charge without device-data collection.',
          },
          retrySafe: true,
        });
      }
      return response(200, {
        success: true,
        route: routeFor({ currency: 'GBP' }, 'one_time'),
        verification: { passed: true, explanation: 'One-time route verified.' },
        threeDSecureVerification:
          unauthenticatedTransactionThreeDSecureVerificationFor(
            { paymentMethod: 'card' },
            'vaulted_one_time_transaction'
          ),
        vaultThreeDSecureVerification:
          recurringVaultThreeDSecureVerification ||
          vaultSetupThreeDSecureVerificationFor({ paymentMethod: 'card' }),
        braintreeResult: { transaction: { status: 'submitted_for_settlement' } },
        recurringModel: 'merchant_managed',
        transactionSource: null,
        vaultUsage: 'one_time_from_vault',
      });
    }

    const subscriptionCancelMatch = url.match(
      /^\/api\/demo\/recurring\/subscriptions\/([^/]+)\/cancel$/
    );
    if (subscriptionCancelMatch) {
      calls.subscriptionCancel += 1;
      return response(200, {
        success: true,
        subscription: { status: 'Canceled' },
        verification: { passed: true, actualPaymentMethod: 'card' },
        recurringModel: 'braintree_subscription',
        transactionSource: null,
        scheduleOwner: 'braintree',
        threeDSecureVerification:
          unauthenticatedTransactionThreeDSecureVerificationFor(
            { paymentMethod: 'card' },
            'subscription_transaction'
          ),
        vaultThreeDSecureVerification:
          recurringVaultThreeDSecureVerification ||
          vaultSetupThreeDSecureVerificationFor({ paymentMethod: 'card' }),
      });
    }

    const subscriptionStatusMatch = url.match(
      /^\/api\/demo\/recurring\/subscriptions\/([^/]+)$/
    );
    if (subscriptionStatusMatch) {
      calls.subscriptionStatus += 1;
      return response(200, {
        success: true,
        verification: { passed: true, actualPaymentMethod: 'card' },
        subscription: {
          status: options.subscriptionStatus || 'Active',
          nextBillingDate: '2026-11-27',
        },
        recurringModel: 'braintree_subscription',
        transactionSource: null,
        scheduleOwner: 'braintree',
        threeDSecureVerification:
          unauthenticatedTransactionThreeDSecureVerificationFor(
            { paymentMethod: 'card' },
            'subscription_transaction'
          ),
        vaultThreeDSecureVerification:
          recurringVaultThreeDSecureVerification ||
          vaultSetupThreeDSecureVerificationFor({ paymentMethod: 'card' }),
        controlPanelUrl:
          'https://sandbox.braintreegateway.com/merchants/test/subscriptions/subscription-1',
      });
    }
    if (url !== '/api/demo/payments/one-time') {
      throw new Error(`Unexpected URL: ${url}`);
    }

    calls.payment += 1;
    const scripted = options.paymentResponse?.(body);
    if (scripted) return scripted;
    if (options.catalogUnavailableAt === 'payment') {
      return catalogUnavailableResponse();
    }
    if (paymentOutcome === 'network-error') {
      throw new Error('connection closed');
    }
    if (paymentOutcome === 'gateway-error') {
      return response(502, {
        success: false,
        error: {
          code: 'BRAINTREE_REQUEST_FAILED',
          message: 'Braintree did not return a usable result.',
        },
        request: safeRequest,
        route,
        audit: { persisted: true },
      });
    }
    if (paymentOutcome === 'inspection-unavailable') {
      return response(502, {
        success: false,
        error: {
          code: 'PAYMENT_METHOD_INSPECTION_FAILED',
          message: 'Braintree could not verify the payment method. No transaction was requested.',
        },
        request: safeRequestFor(body),
        route,
        retrySafe: true,
      });
    }

    const transactionResult = {
      transaction: {
        id: 'transaction-1',
        status: paymentOutcome === 'authorized' ? 'authorized' :
          paymentOutcome === 'expected-decline' ? 'processor_declined' :
            'submitted_for_settlement',
        amount: body?.amount || '10.00',
        currencyIsoCode: 'GBP',
        merchantAccountId:
          paymentOutcome === 'route-mismatch' ? 'vmUSD' : 'paypal2',
        ...(options.transactionFields || {}),
      },
    };

    if (paymentOutcome === 'matched-proof' || paymentOutcome === 'settled-proof') {
      return response(200, {
        success: true,
        paymentApproved: true,
        request: { ...safeRequestFor(body), amount: body?.amount },
        route,
        braintreeResult: transactionResult,
        transactionStatus: paymentOutcome === 'settled-proof' ? 'settled' : 'submitted_for_settlement',
        demoOutcome: { expected: 'approved', actual: 'approved', matched: true },
        verification: {
          passed: true,
          expectedMerchantAccountId: 'paypal2',
          actualMerchantAccountId: 'paypal2',
          explanation: 'The returned merchant account matches.',
        },
        currencyVerification: {
          passed: true,
          expectedCurrency: 'GBP',
          actualCurrency: 'GBP',
          explanation: 'The returned currency matches.',
        },
        paymentMethodVerification: {
          passed: true,
          expectedPaymentMethod: 'card',
          actualPaymentMethod: 'card',
          explanation: 'The returned payment method matches.',
        },
        threeDSecureVerification: threeDSecureVerificationFor(body),
        controlPanelUrl:
          'https://sandbox.braintreegateway.com/merchants/test/transactions/transaction-1',
        auditEventId: 'event-proof-1',
        audit: { persisted: true },
      });
    }

    if (paymentOutcome === 'authorized') {
      return response(200, {
        success: true,
        paymentApproved: true,
        request: {
          ...safeRequestFor(body),
          transactionMode: 'authorize_only',
          amount: body?.amount,
        },
        route,
        braintreeResult: transactionResult,
        transactionStatus: 'authorized',
        auditEventId: 'event-authorized-1',
        demoOutcome: { expected: 'approved', actual: 'approved', matched: true },
        verification: {
          passed: true,
          explanation: 'The returned merchant account matches.',
        },
        currencyVerification: {
          passed: true,
          explanation: 'The returned currency matches.',
        },
        paymentMethodVerification: {
          passed: true,
          actualPaymentMethod: body?.paymentMethod || 'card',
          explanation: 'The returned payment method matches.',
        },
        threeDSecureVerification: threeDSecureVerificationFor(body),
        audit: { persisted: true },
      });
    }

    if (paymentOutcome === 'expected-decline') {
      return response(200, {
        success: true,
        paymentApproved: false,
        request: {
          ...safeRequest,
          expectedOutcome: 'processor_declined',
          amount: body?.amount,
        },
        route,
        braintreeResult: transactionResult,
        transactionStatus: 'processor_declined',
        demoOutcome: {
          expected: 'processor_declined',
          actual: 'processor_declined',
          matched: true,
        },
        verification: {
          passed: true,
          explanation: 'The returned merchant account matches.',
        },
        threeDSecureVerification: {
          ...threeDSecureVerificationFor(body),
          performed: true,
          status: 'authenticate_successful',
          liabilityShiftPossible: true,
          liabilityShifted: true,
        },
        auditEventId: 'event-decline-1',
        audit: { persisted: true },
      });
    }

    if (paymentOutcome === 'expected-rejection') {
      return response(200, {
        success: true,
        paymentApproved: false,
        request: {
          ...safeRequest,
          expectedOutcome: 'gateway_rejected',
          amount: body?.amount,
        },
        route,
        braintreeResult: transactionResult,
        transactionStatus: 'gateway_rejected',
        demoOutcome: {
          expected: 'gateway_rejected',
          actual: 'gateway_rejected',
          matched: true,
        },
        verification: {
          passed: true,
          explanation: 'The returned merchant account matches.',
        },
        threeDSecureVerification: threeDSecureVerificationFor(body),
        auditEventId: 'event-rejection-1',
        audit: { persisted: true },
      });
    }

    if (paymentOutcome === 'unexpected-approved') {
      return response(422, {
        success: false,
        paymentApproved: true,
        request: {
          ...safeRequest,
          expectedOutcome: 'processor_declined',
          amount: body?.amount,
        },
        route,
        braintreeResult: transactionResult,
        transactionStatus: 'submitted_for_settlement',
        demoOutcome: {
          expected: 'processor_declined',
          actual: 'approved',
          matched: false,
        },
        verification: {
          passed: true,
          explanation: 'The returned merchant account matches.',
        },
        threeDSecureVerification: threeDSecureVerificationFor(body),
        auditEventId: 'event-unexpected-1',
        error: {
          code: 'UNEXPECTED_DEMO_OUTCOME',
          message: 'Braintree approved this payment, but the plan was Declined by the bank. Do not retry this transaction.',
        },
        audit: { persisted: true },
      });
    }

    if (paymentOutcome === 'bank-check-stopped') {
      return response(422, {
        success: false,
        paymentApproved: false,
        request: safeRequestFor(body),
        route,
        threeDSecureVerification: threeDSecureVerificationFor(body),
        auditEventId: 'event-blocked-1',
        error: {
          code: 'THREE_D_SECURE_AUTHENTICATION_FAILED',
          message: 'The bank check did not pass, so no payment was sent.',
        },
        retrySafe: true,
        audit: { persisted: true },
      });
    }

    if (paymentOutcome === 'audit-warning') {
      return response(200, {
        success: true,
        request: safeRequest,
        route,
        braintreeResult: transactionResult,
        verification: {
          passed: true,
          explanation: 'The returned merchant account matches.',
        },
        threeDSecureVerification: threeDSecureVerificationFor(body),
        audit: {
          persisted: false,
          warning: 'The transaction completed, but its audit event was not saved. Do not retry.',
        },
      });
    }

    return response(502, {
      success: false,
      error: {
        code: 'ROUTE_VERIFICATION_FAILED',
        message: 'A transaction was returned on another account. Do not retry.',
      },
      request: safeRequest,
      route,
      braintreeResult: transactionResult,
      verification: {
        passed: false,
        expectedMerchantAccountId: 'paypal2',
        actualMerchantAccountId: 'vmUSD',
        explanation: 'Expected paypal2 but Braintree returned vmUSD.',
      },
      threeDSecureVerification: threeDSecureVerificationFor(body),
      audit: { persisted: true },
      controlPanelUrl:
        'https://sandbox.braintreegateway.com/merchants/test/transactions/transaction-1',
    });
  }

  const refreshButton = new FakeElement();
  const refreshStatus = new FakeElement();
  const staleCatalogContent = [new FakeElement(), new FakeElement()];
  const runnerSteps = ['choose', 'preview', 'pay', 'verify'].map((name) => {
    const step = new FakeElement();
    step.dataset.runnerStep = name;
    return step;
  });
  const presets = (options.presets || []).map((preset) => {
    const element = new FakeElement();
    element.dataset = { ...preset };
    element.classList = new FakeClassList();
    return element;
  });
  const document = {
    // Tests set this to model where focus sits; null means nothing is focused.
    activeElement: null,
    body: {
      dataset: {
        catalogAvailable: options.catalogAvailable === false ? 'false' : 'true',
      },
    },
    querySelector(selector) {
      const id = selector.slice(1);
      return elements[id] || createdElements.find((element) => element.id === id && element.parentNode) || null;
    },
    querySelectorAll(selector) {
      if (selector === '[data-catalog-refresh]') return [refreshButton];
      if (selector === '[data-refresh-status]') return [refreshStatus];
      if (selector === '[data-catalog-stale-content]') return staleCatalogContent;
      if (selector === '[data-runner-step]') return runnerSteps;
      if (selector === '.scenario-preset') return presets;
      if (selector === 'input[name="paymentType"]') {
        return [elements['payment-type-one-time'], elements['payment-type-recurring']];
      }
      if (selector === 'input[name="threeDSecureScenario"]') {
        return threeDSecureScenarioOptions;
      }
      return [];
    },
    createElement() {
      const element = new FakeElement();
      createdElements.push(element);
      return element;
    },
  };
  const window = {
    confirm(message) {
      calls.confirmations.push(message);
      return options.confirmCancellation !== false;
    },
    location: {
      hash: options.hash || '',
      reload() {
        calls.reload += 1;
      },
    },
    braintree: {
      client: {
        async create(createOptions) {
          const client = { id: `client-${calls.clientCreates.length + 1}` };
          calls.clientCreates.push({
            options: structuredClone(createOptions),
            client,
          });
          return client;
        },
      },
      hostedFields: {
        async create(createOptions) {
          calls.hostedFields += 1;
          calls.hostedFieldsCreates.push(createOptions);
          return {
            async tokenize(tokenizeOptions) {
              calls.tokenizeOptions.push(structuredClone(tokenizeOptions ?? null));
              return {
                nonce: 'test-payment-method-reference',
                details: { bin: '400000' },
                ...(options.regulationEnvironment
                  ? { authenticationInsight: { regulationEnvironment: options.regulationEnvironment } }
                  : {}),
              };
            },
            async teardown() {},
          };
        },
      },
      threeDSecure: {
        async create(createOptions) {
          if (options.threeDSecureCreateError) {
            throw new Error('3D Secure setup failed.');
          }
          calls.threeDSecureCreates.push(createOptions);
          return {
            async verifyCard(verificationOptions) {
              const recorded = {
                amount: verificationOptions.amount,
                nonce: verificationOptions.nonce,
                bin: verificationOptions.bin,
                collectDeviceData: verificationOptions.collectDeviceData,
                ...(verificationOptions.requestedExemptionType
                  ? { requestedExemptionType: verificationOptions.requestedExemptionType }
                  : {}),
                hasOnLookupComplete:
                  typeof verificationOptions.onLookupComplete === 'function',
              };
              calls.threeDSecureVerifications.push(recorded);
              if (typeof verificationOptions.onLookupComplete === 'function') {
                verificationOptions.onLookupComplete({}, () => {
                  calls.threeDSecureLookupCompletes += 1;
                });
              }
              if (options.threeDSecureVerifyError) {
                throw new Error('Issuer authentication was canceled.');
              }
              if (options.threeDSecureDeferred) {
                options.threeDSecureDeferred.started = true;
                return new Promise((resolve, reject) => {
                  options.threeDSecureDeferred.resolve = resolve;
                  options.threeDSecureDeferred.reject = reject;
                });
              }
              return options.threeDSecureResult || {
                nonce: 'three-d-secure-upgraded-reference',
                liabilityShiftPossible: true,
                liabilityShifted: true,
              };
            },
            async teardown() {
              calls.threeDSecureTeardowns += 1;
            },
          };
        },
      },
      ...(options.dataCollectorAbsent
        ? {}
        : {
            dataCollector: {
              async create(createOptions) {
                calls.dataCollectorCreates.push({ client: createOptions.client });
                return {
                  deviceData: options.deviceData ?? 'device-data-fixture',
                  async teardown() {
                    calls.dataCollectorTeardowns += 1;
                  },
                };
              },
            },
          }),
      paypalCheckout: {
        async create() {
          calls.paypalCheckout += 1;
          return {
            async loadPayPalSDK(loadOptions) {
              calls.paypalSdkLoads += 1;
              calls.paypalLoadOptions.push(structuredClone(loadOptions));
              const namespace = loadOptions?.dataAttributes?.namespace;
              window[namespace] = {
                FUNDING: { PAYPAL: 'paypal', PAYLATER: 'paylater' },
                Buttons(buttonConfig) {
                  calls.paypalButtons += 1;
                  calls.paypalButtonConfigs.push(buttonConfig);
                  const payLater = buttonConfig.fundingSource === 'paylater';
                  // The PAYPAL button's config is the one the tests drive; callbacks are shared anyway.
                  if (!payLater) calls.paypalButtonConfig = buttonConfig;
                  // The SDK rejects any style.label outside this list ("Invalid label: paylater").
                  const label = buttonConfig.style?.label;
                  if (label !== undefined && !PAYPAL_STYLE_LABELS.includes(label)) {
                    throw new Error(`Invalid label: ${label}`);
                  }
                  if (payLater && options.payLaterBuildThrows) {
                    throw new Error('Pay Later could not be built.');
                  }
                  return {
                    isEligible() {
                      return payLater
                        ? options.payLaterEligible !== false
                        : options.paypalEligible !== false;
                    },
                    async render(selector) {
                      calls.paypalRenderSelectors.push(selector);
                      if (payLater && options.payLaterRenderThrows) {
                        throw new Error('Pay Later failed to render.');
                      }
                      if (!payLater && options.paypalRenderThrows) {
                        throw new Error('PayPal failed to render.');
                      }
                      if (payLater) {
                        calls.paypalPayLaterRenders += 1;
                      } else {
                        calls.paypalRenders += 1;
                      }
                      document.querySelector(selector)?.append({ kind: 'paypal-button' });
                    },
                    async close() {
                      calls.paypalButtonCloses += 1;
                    },
                  };
                },
                Messages(messageConfig) {
                  calls.paypalMessageConfigs.push(structuredClone(messageConfig));
                  return {
                    async render(selector) {
                      calls.paypalMessageRenders.push(selector);
                      if (!options.paypalMessageEmpty) {
                        document.querySelector(selector)?.append({ kind: 'paypal-message' });
                      }
                    },
                  };
                },
              };
            },
            async createPayment(createOptions) {
              calls.paypalCreates.push(structuredClone(createOptions));
              return createOptions.flow === 'vault'
                ? 'sandbox-billing-token'
                : 'sandbox-order-id';
            },
            async tokenizePayment() {
              calls.paypalTokenizes += 1;
              if (options.paypalTokenizeError) {
                throw new Error('PayPal tokenization failed safely.');
              }
              return { nonce: 'test-paypal-payment-method-reference' };
            },
            async teardown() {
              calls.paypalTeardowns += 1;
            },
          };
        },
      },
    },
  };
  if (options.threeDSecureAvailable === false) {
    delete window.braintree.threeDSecure;
  }
  if (options.hostedFieldsAvailable === false) {
    delete window.braintree.hostedFields;
  }
  if (options.paypalAvailable === false) {
    delete window.braintree.paypalCheckout;
  }

  const script = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'scripts', 'demo.js'),
    'utf8'
  );
  vm.runInNewContext(script, {
    document,
    window,
    fetch,
    console,
    navigator: options.navigator,
  });

  return {
    calls,
    elements,
    document,
    refreshButton,
    refreshStatus,
    staleCatalogContent,
    runnerSteps,
    threeDSecureScenarioOptions,
    presets,
  };
}

// Chooses one-time or recurring the way a presenter does: check its radio, then fire change.
async function choosePaymentType(elements, paymentType) {
  const target = elements[paymentType === 'recurring' ? 'payment-type-recurring' : 'payment-type-one-time'];
  for (const id of ['payment-type-one-time', 'payment-type-recurring']) {
    elements[id].checked = elements[id] === target;
  }
  await target.dispatch('change');
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail('Timed out waiting for the demo client state');
}

async function choosePayPal(harness) {
  harness.elements['payment-method-card'].checked = false;
  harness.elements['payment-method-paypal'].checked = true;
  await harness.elements['payment-method-paypal'].dispatch('change');
  await waitFor(() => harness.calls.paypalRenders > 0);
}

test('method chooser exposes only policy-enabled methods for the resolved account', async () => {
  const cardOnly = createClientHarness('authorized', {
    paymentMethods: ['card'],
  });
  await waitFor(() => cardOnly.calls.hostedFields === 1);

  assert.equal(cardOnly.elements['payment-method-paypal-option'].hidden, true);
  assert.equal(cardOnly.elements['payment-method-paypal'].disabled, true);
  assert.match(
    cardOnly.elements['payment-method-availability'].textContent,
    /only method this account accepts/i
  );
  assert.equal(cardOnly.calls.paypalCheckout, 0);

  const both = createClientHarness('authorized');
  await waitFor(() => both.calls.hostedFields === 1);
  assert.equal(both.elements['payment-method-paypal-option'].hidden, false);
  assert.equal(both.elements['payment-method-paypal'].disabled, false);
  assert.match(
    both.elements['payment-method-availability'].textContent,
    /Card and PayPal/i
  );
});

test('required 3D Secure shares the Hosted Fields client and submits only the upgraded nonce', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 &&
    harness.calls.threeDSecureCreates.length === 1 &&
    !harness.elements['run-payment'].disabled
  );

  const hostedFieldsOptions = harness.calls.hostedFieldsCreates[0];
  const threeDSecureOptions = harness.calls.threeDSecureCreates[0];
  assert.equal(harness.calls.clientCreates.length, 1);
  assert.equal(hostedFieldsOptions.client, threeDSecureOptions.client);
  assert.equal(
    hostedFieldsOptions.client,
    harness.calls.clientCreates[0].client
  );
  assert.equal(threeDSecureOptions.version, 2);
  assert.equal(harness.elements['three-d-secure-panel'].hidden, false);
  assert.match(
    harness.elements['three-d-secure-policy-badge'].textContent,
    /Required/
  );

  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.deepEqual(harness.calls.threeDSecureVerifications, [
    {
      amount: '10.00',
      nonce: 'test-payment-method-reference',
      bin: '400000',
      collectDeviceData: true,
      hasOnLookupComplete: true,
    },
  ]);
  assert.equal(harness.calls.threeDSecureLookupCompletes, 1);
  assert.equal(harness.calls.payment, 1);
  const paymentRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(
    paymentRequest.body.paymentMethodNonce,
    'three-d-secure-upgraded-reference'
  );
  for (const untrustedField of [
    'threeDSecurePolicy',
    'threeDSecureVerification',
    'liabilityShiftPossible',
    'liabilityShifted',
  ]) {
    assert.equal(Object.hasOwn(paymentRequest.body, untrustedField), false);
  }
  assert.equal(
    harness.elements['verification-title'].textContent,
    'Confirmed: Braintree processed this as planned'
  );
  assert.equal(harness.elements['three-d-secure-policy-proof'].textContent, 'Required');
  assert.equal(
    harness.elements['three-d-secure-status-proof'].textContent,
    'Authenticated'
  );
  assert.equal(harness.elements['liability-shift-possible-proof'].textContent, 'Yes');
  assert.equal(harness.elements['liability-shifted-proof'].textContent, 'Yes');
  assert.equal(
    harness.elements['demo-payment-form'].attributes.has('aria-busy'),
    false
  );
});

test('optional 3D Secure can be switched off without posting an authority claim', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() =>
    harness.calls.hostedFields === 1 &&
    harness.calls.threeDSecureCreates.length === 1 &&
    !harness.elements['run-payment'].disabled
  );

  harness.elements['three-d-secure-enabled'].checked = false;
  await harness.elements['three-d-secure-enabled'].dispatch('change');
  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.equal(harness.calls.threeDSecureVerifications.length, 0);
  assert.equal(harness.calls.payment, 1);
  const paymentRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(
    paymentRequest.body.paymentMethodNonce,
    'test-payment-method-reference'
  );
  assert.equal(Object.hasOwn(paymentRequest.body, 'threeDSecurePolicy'), false);
  assert.equal(Object.hasOwn(paymentRequest.body, 'liabilityShifted'), false);
  assert.equal(harness.elements['three-d-secure-policy-proof'].textContent, 'Optional');
  assert.equal(
    harness.elements['three-d-secure-status-proof'].textContent,
    'Bank check not run'
  );
});

test('a resolved failed authentication stops before payment on an optional route', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecureResult: {
      nonce: 'failed-three-d-secure-reference',
      liabilityShiftPossible: true,
      liabilityShifted: false,
    },
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 &&
    harness.calls.threeDSecureCreates.length === 1 &&
    !harness.elements['run-payment'].disabled
  );

  harness.threeDSecureScenarioOptions[0].checked = false;
  harness.threeDSecureScenarioOptions[2].checked = true;
  await harness.threeDSecureScenarioOptions[2].dispatch('change');
  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.equal(harness.calls.threeDSecureVerifications.length, 1);
  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.elements['inspector-state'].textContent, 'Bank check stopped');
  assert.match(harness.elements['checkout-status'].textContent, /bank check failed, as selected/i);
  assert.match(harness.elements['checkout-status'].textContent, /No payment was sent/i);
});

test('selecting the failed scenario cannot submit a card that authenticated successfully', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() =>
    harness.calls.hostedFields === 1 &&
    harness.calls.threeDSecureCreates.length === 1 &&
    !harness.elements['run-payment'].disabled
  );

  harness.threeDSecureScenarioOptions[0].checked = false;
  harness.threeDSecureScenarioOptions[2].checked = true;
  await harness.threeDSecureScenarioOptions[2].dispatch('change');
  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.equal(harness.calls.threeDSecureVerifications.length, 1);
  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.calls.recurringStart, 0);
  assert.equal(harness.elements['run-payment'].disabled, false);
  assert.match(harness.elements['checkout-status'].textContent, /bank check passed/i);
  assert.match(harness.elements['checkout-status'].textContent, /failure test card/i);
  assert.match(harness.elements['checkout-status'].textContent, /No payment was sent/i);
});

test('changing 3D Secure controls clears proof from the prior transaction', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() =>
    harness.calls.hostedFields === 1 &&
    harness.calls.threeDSecureCreates.length === 1 &&
    !harness.elements['run-payment'].disabled
  );

  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.equal(harness.elements['verification-card'].hidden, false);
  assert.equal(harness.elements['three-d-secure-proof'].hidden, false);

  harness.elements['three-d-secure-enabled'].checked = false;
  await harness.elements['three-d-secure-enabled'].dispatch('change');
  assert.equal(harness.elements['verification-card'].hidden, true);
  assert.equal(harness.elements['three-d-secure-proof'].hidden, true);
  assert.equal(harness.elements['result-json'].textContent, 'No payment has been sent.');

  harness.elements['verification-card'].hidden = false;
  harness.elements['three-d-secure-proof'].hidden = false;
  harness.elements['result-json'].textContent = '{"stale":true}';
  harness.threeDSecureScenarioOptions[0].checked = false;
  harness.threeDSecureScenarioOptions[1].checked = true;
  await harness.threeDSecureScenarioOptions[1].dispatch('change');
  assert.equal(harness.elements['verification-card'].hidden, true);
  assert.equal(harness.elements['three-d-secure-proof'].hidden, true);
  assert.equal(harness.elements['result-json'].textContent, 'No payment has been sent.');
});

test('3D Secure authentication failure stops before payment and clears the busy state', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
    threeDSecureVerifyError: true,
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled
  );

  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.equal(harness.calls.threeDSecureVerifications.length, 1);
  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.calls.recurringStart, 0);
  assert.equal(harness.elements['run-payment'].disabled, false);
  assert.equal(
    harness.elements['demo-payment-form'].attributes.has('aria-busy'),
    false
  );
  assert.equal(
    harness.elements['three-d-secure-status'].textContent,
    'The bank check stopped the payment.'
  );
  assert.equal(
    harness.elements['three-d-secure-status'].dataset.state,
    'failed'
  );
  assert.equal(
    harness.elements['inspector-state'].textContent,
    'Bank check stopped'
  );
  assert.match(
    harness.elements['checkout-status'].textContent,
    /No payment was sent/i
  );
});

test('a stale 3D Secure challenge cannot submit its upgraded nonce on a newer route', async () => {
  const deferred = {};
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
    threeDSecureDeferred: deferred,
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled
  );

  const submission = harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => deferred.started === true);
  assert.equal(
    harness.elements['demo-payment-form'].attributes.get('aria-busy'),
    'true'
  );

  harness.elements.currency.value = 'JPY';
  await harness.elements.currency.dispatch('change');
  await waitFor(() =>
    harness.calls.preview >= 2 && harness.calls.threeDSecureTeardowns >= 1
  );
  deferred.resolve({
    nonce: 'stale-three-d-secure-reference',
    liabilityShiftPossible: true,
    liabilityShifted: true,
  });
  await submission;

  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.calls.recurringStart, 0);
  assert.ok(harness.calls.threeDSecureTeardowns >= 1);
  assert.equal(
    harness.elements['demo-payment-form'].attributes.has('aria-busy'),
    false
  );
  assert.match(harness.elements['checkout-status'].textContent, /earlier payment/i);
});

test('a required route fails closed when the 3D Secure SDK is unavailable', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
    threeDSecureAvailable: false,
  });
  await waitFor(() =>
    harness.elements['inspector-state'].textContent === 'Bank check unavailable'
  );

  assert.equal(harness.calls.token, 0);
  assert.equal(harness.calls.hostedFields, 0);
  assert.equal(harness.calls.threeDSecureCreates.length, 0);
  assert.equal(harness.elements['run-payment'].disabled, true);
  assert.equal(harness.elements['three-d-secure-panel'].hidden, false);
  assert.match(
    harness.elements['three-d-secure-status'].textContent,
    /bank check is required, but it could not load/i
  );
  assert.match(
    harness.elements['checkout-status'].textContent,
    /needs a bank check, but the bank-check tool did not load/i
  );
});

test('a required route fails closed when the 3D Secure component cannot initialize', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'required',
    threeDSecureCreateError: true,
  });
  await waitFor(() =>
    harness.elements['inspector-state'].textContent === 'Bank check failed to start'
  );

  assert.equal(harness.calls.token, 1);
  assert.equal(harness.calls.hostedFields, 0);
  assert.equal(harness.calls.payment, 0);
  assert.equal(harness.elements['run-payment'].disabled, true);
  assert.equal(harness.elements['three-d-secure-status'].dataset.state, 'failed');
  assert.match(
    harness.elements['checkout-status'].textContent,
    /needs a bank check, but it could not start/i
  );
});

test('an optional 3D Secure initialization failure falls back to plain card checkout', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecureCreateError: true,
  });
  await waitFor(() =>
    harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled
  );

  assert.equal(harness.elements['three-d-secure-enabled'].checked, false);
  assert.equal(harness.elements['three-d-secure-status'].dataset.state, 'unavailable');
  assert.match(
    harness.elements['three-d-secure-status'].textContent,
    /optional bank check is unavailable/i
  );

  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.equal(harness.calls.threeDSecureVerifications.length, 0);
  assert.equal(harness.calls.payment, 1);
  const paymentRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(paymentRequest.body.paymentMethodNonce, 'test-payment-method-reference');
});

test('PayPal one-time checkout stays Braintree-mediated and submits its declared method', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);

  await choosePayPal(harness);

  // Simulate the result stays unlocked for one-time PayPal (item A1).
  assert.equal(harness.elements['expected-outcome'].value, 'approved');
  assert.equal(harness.elements['expected-outcome'].disabled, false);
  assert.equal(harness.elements['card-fields'].hidden, true);
  assert.equal(harness.elements['three-d-secure-panel'].hidden, true);
  assert.equal(harness.elements['paypal-fields'].hidden, false);
  assert.equal(harness.elements['run-payment'].hidden, true);
  assert.equal(harness.calls.paypalCheckout, 1);
  assert.equal(harness.calls.paypalSdkLoads, 1);
  assert.equal(harness.calls.paypalLoadOptions[0].currency, 'GBP');
  assert.equal(harness.calls.paypalLoadOptions[0].intent, 'capture');
  assert.match(
    harness.calls.paypalLoadOptions[0].dataAttributes.namespace,
    /^MerchantDemoPayPal_/
  );

  await harness.calls.paypalButtonConfig.createOrder();
  assert.deepEqual(harness.calls.paypalCreates[0], {
    flow: 'checkout',
    amount: '10.00',
    currency: 'GBP',
    intent: 'capture',
  });
  await harness.calls.paypalButtonConfig.onApprove({
    orderID: 'sandbox-order-id',
    payerID: 'sandbox-payer',
  });

  const paymentRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(harness.calls.paypalTokenizes, 1);
  assert.equal(harness.calls.threeDSecureVerifications.length, 0);
  assert.ok(harness.calls.threeDSecureTeardowns >= 1);
  assert.equal(paymentRequest.body.paymentMethod, 'paypal');
  assert.equal(
    paymentRequest.body.paymentMethodNonce,
    'test-paypal-payment-method-reference'
  );
  assert.equal(Object.hasOwn(paymentRequest.body, 'merchantAccountId'), false);
  assert.equal(
    harness.elements['verification-title'].textContent,
    'Confirmed: Braintree processed this as planned'
  );
  assert.match(harness.elements['verification-copy'].textContent, /PayPal/);
});

test('PayPal setup is reused by configuration and cancel remains safely retryable', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);

  const firstButtonConfig = harness.calls.paypalButtonConfig;
  await firstButtonConfig.createOrder();
  firstButtonConfig.onCancel();
  assert.equal(harness.calls.payment, 0);
  assert.match(harness.elements['checkout-status'].textContent, /closed before approval/i);
  assert.equal(harness.elements.currency.disabled, false);

  harness.elements['payment-method-paypal'].checked = false;
  harness.elements['payment-method-card'].checked = true;
  await harness.elements['payment-method-card'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalRenders === 2);

  assert.equal(harness.calls.paypalCheckout, 2);
  assert.equal(harness.calls.paypalSdkLoads, 1);
  assert.ok(harness.calls.paypalTeardowns >= 1);
  assert.ok(harness.calls.paypalButtonCloses >= 1);
});

test('PayPal authorize intent matches SDK setup and Braintree payment creation', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);

  harness.elements['transaction-mode'].value = 'authorize_only';
  await harness.elements['transaction-mode'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);

  assert.equal(harness.calls.paypalLoadOptions.at(-1).intent, 'authorize');
  await harness.calls.paypalButtonConfig.createOrder();
  assert.equal(harness.calls.paypalCreates.at(-1).intent, 'authorize');
  harness.calls.paypalButtonConfig.onCancel();
});

test('stale PayPal callbacks and tokenization errors stop before the server', async () => {
  const stale = createClientHarness('authorized');
  await waitFor(() => stale.calls.hostedFields === 1);
  await choosePayPal(stale);
  const staleConfig = stale.calls.paypalButtonConfig;

  stale.elements['transaction-mode'].value = 'authorize_only';
  await stale.elements['transaction-mode'].dispatch('change');
  await waitFor(() => stale.calls.paypalRenders === 2);
  assert.throws(
    () => staleConfig.createOrder(),
    /no longer current/i
  );
  await staleConfig.onApprove({ orderID: 'stale-order' });
  assert.equal(stale.calls.paypalTokenizes, 0);
  assert.equal(stale.calls.payment, 0);
  assert.match(stale.elements['checkout-status'].textContent, /earlier check/i);

  const failedTokenization = createClientHarness('authorized', {
    paypalTokenizeError: true,
  });
  await waitFor(() => failedTokenization.calls.hostedFields === 1);
  await choosePayPal(failedTokenization);
  await failedTokenization.calls.paypalButtonConfig.createOrder();
  await failedTokenization.calls.paypalButtonConfig.onApprove({
    orderID: 'sandbox-order-id',
  });
  assert.equal(failedTokenization.calls.payment, 0);
  assert.match(
    failedTokenization.elements['checkout-status'].textContent,
    /tokenization failed safely/i
  );
});

// Reads the PayPal panel's funding sources in the order they were built.
function fundingSourcesOf(harness) {
  return harness.calls.paypalButtonConfigs.map((config) => config.fundingSource);
}

test('one-time PayPal renders only PayPal and Pay Later, with the Pay Later message and GB buyer country in Sandbox', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalPayLaterRenders === 1 && harness.calls.paypalMessageRenders.length === 1);

  assert.deepEqual(fundingSourcesOf(harness), ['paypal', 'paylater']);
  assert.deepEqual(harness.calls.paypalRenderSelectors, ['#paypal-button', '#paypal-paylater-button']);
  const loadOptions = harness.calls.paypalLoadOptions.at(-1);
  assert.equal(loadOptions.components, 'buttons,messages');
  assert.equal(loadOptions['enable-funding'], 'paylater');
  assert.equal(loadOptions['buyer-country'], 'GB');
  assert.equal(loadOptions.currency, 'GBP');
  assert.ok(harness.calls.paypalMessageRenders.length >= 1);
  assert.ok(harness.calls.paypalMessageRenders.every((selector) => /^#paypal-messages-\d+$/.test(selector)));
  assert.deepEqual(harness.calls.paypalMessageConfigs.at(-1), { amount: '10.00' });
  assert.equal(harness.elements['paypal-paylater-button'].hidden, false);
  assert.equal(harness.elements['paypal-messages'].hidden, false);
  assert.equal(harness.elements['paypal-paylater-button'].children.length, 1);
  // Both buttons share the same callbacks, so either one reaches the same checks.
  assert.equal(
    harness.calls.paypalButtonConfigs[1].createOrder,
    harness.calls.paypalButtonConfigs[0].createOrder
  );
});

test('buyer-country is never sent outside Sandbox', async () => {
  const harness = createClientHarness('authorized', { buyerCountry: '' });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  const loadOptions = harness.calls.paypalLoadOptions.at(-1);
  assert.equal(Object.hasOwn(loadOptions, 'buyer-country'), false);
  assert.equal(loadOptions.components, 'buttons,messages');
});

test('Pay Later never carries a style.label the PayPal SDK rejects', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalPayLaterRenders === 1);

  const payLaterConfig = harness.calls.paypalButtonConfigs.find((config) => config.fundingSource === 'paylater');
  assert.ok(payLaterConfig, 'Pay Later is built');
  assert.equal(Object.hasOwn(payLaterConfig.style, 'label'), false);
  assert.equal(payLaterConfig.style.shape, 'rect');
  assert.equal(payLaterConfig.style.height, 45);
  for (const config of harness.calls.paypalButtonConfigs) {
    const label = config.style?.label;
    if (label !== undefined) assert.ok(PAYPAL_STYLE_LABELS.includes(label), `label ${label} is valid`);
  }
});

test('a Pay Later render that throws leaves PayPal rendered, Pay Later hidden and the runner usable', async () => {
  const harness = createClientHarness('authorized', { payLaterRenderThrows: true });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalRenders === 1 && harness.elements['checkout-status'].textContent.includes('PayPal is ready'));

  assert.equal(harness.calls.paypalRenders, 1);
  assert.equal(harness.elements['paypal-button'].children.length, 1);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.elements['paypal-paylater-button'].children.length, 0);
  assert.doesNotMatch(harness.elements['checkout-status'].textContent, /Pay Later failed/);
  assert.notEqual(harness.elements['inspector-state'].textContent, 'Could not start');
});

test('a Pay Later build that throws never blocks the PayPal button', async () => {
  const harness = createClientHarness('authorized', { payLaterBuildThrows: true });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalRenders === 1 && harness.elements['checkout-status'].textContent.includes('PayPal is ready'));

  assert.equal(harness.calls.paypalRenders, 1);
  assert.equal(harness.calls.paypalPayLaterRenders, 0);
  assert.equal(harness.elements['paypal-button'].children.length, 1);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.notEqual(harness.elements['inspector-state'].textContent, 'Could not start');
});

test('a PayPal render that throws still shows the error state', async () => {
  const harness = createClientHarness('authorized', { paypalRenderThrows: true });
  await waitFor(() => harness.calls.hostedFields === 1);
  // choosePayPal waits for a PayPal render, which this test makes fail on purpose.
  harness.elements['payment-method-card'].checked = false;
  harness.elements['payment-method-paypal'].checked = true;
  await harness.elements['payment-method-paypal'].dispatch('change');
  await waitFor(() => harness.elements['inspector-state'].textContent === 'Could not start');

  assert.match(harness.elements['checkout-status'].textContent, /PayPal failed to render\./);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.elements['paypal-paylater-button'].children.length, 0);
});

test('Pay Later stays hidden when PayPal reports it ineligible, and PayPal still renders', async () => {
  const harness = createClientHarness('authorized', { payLaterEligible: false });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);

  assert.equal(harness.calls.paypalRenders, 1);
  assert.equal(harness.calls.paypalPayLaterRenders, 0);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.elements['paypal-messages'].hidden, true);
  assert.equal(harness.calls.paypalMessageRenders.length, 0);
});

test('a Pay Later message that renders nothing leaves no gap', async () => {
  const harness = createClientHarness('authorized', { paypalMessageEmpty: true });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalMessageRenders.length === 1);

  assert.equal(harness.elements['paypal-messages'].children.length, 0);
  assert.equal(harness.elements['paypal-messages'].hidden, true);
});

test('the Pay Later message follows the amount, and a stale amount never opens PayPal', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalMessageRenders.length === 1);
  const staleCreate = harness.calls.paypalButtonConfig.createOrder;

  harness.elements.amount.value = '27.35';
  await harness.elements.amount.dispatch('input');
  await waitFor(() => harness.calls.paypalMessageConfigs.at(-1)?.amount === '27.35');
  assert.equal(harness.elements['paypal-messages'].hidden, false);

  harness.elements.amount.value = 'abc';
  await harness.elements.amount.dispatch('input');
  await waitFor(() => harness.elements['paypal-messages'].hidden === true);
  assert.equal(harness.calls.paypalMessageRenders.length, 2);

  // createOrder reads the amount at click time, so the window opens with the amount on the page.
  harness.elements.amount.value = '31.00';
  await harness.elements.amount.dispatch('input');
  await staleCreate();
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '31.00');
});

test('changing the outcome after PayPal rendered rebuilds the buttons and never opens with the old amount', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  const approvedCreate = harness.calls.paypalButtonConfig.createOrder;

  harness.elements['expected-outcome'].value = 'gateway_rejected';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.paypalRenders === 2);

  assert.throws(() => approvedCreate(), /no longer current/i);
  assert.equal(harness.elements.amount.value, '5001.00');
  await harness.calls.paypalButtonConfig.createOrder();
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '5001.00');
  assert.equal(harness.elements.amount.readOnly, true);
});

test('the decline and rejection outcomes read as PayPal labels in the select and the rate line', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  const labels = () => harness.elements['expected-outcome'].options.map((option) => option.textContent);

  assert.deepEqual(labels(), ['Approved', 'Declined by the bank', 'Rejected by Braintree']);
  await choosePayPal(harness);
  assert.deepEqual(labels(), ['Approved', 'Declined by PayPal', 'Rejected by Braintree']);

  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.paypalRenders === 2);
  assert.match(harness.elements['demo-rate'].textContent, /^Declined by PayPal;/);

  harness.elements['payment-method-paypal'].checked = false;
  harness.elements['payment-method-card'].checked = true;
  await harness.elements['payment-method-card'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  assert.deepEqual(labels(), ['Approved', 'Declined by the bank', 'Rejected by Braintree']);
});

// A PayPal result for the one-time route, with the server's answer shaped by the test.
function paypalPaymentResponse(body, {
  status = 200,
  paymentApproved = false,
  expected,
  actual,
  success = true,
  error,
}) {
  const paymentMethod = body?.paymentMethod || 'paypal';
  const payload = {
    success,
    paymentApproved,
    request: { ...body, paymentMethod, expectedOutcome: expected },
    route: {
      matched: true,
      intent: { currency: 'GBP', paymentType: 'one_time' },
      account: {
        key: 'gbp',
        label: 'UK Store – GBP',
        merchantAccountId: 'paypal2',
        paymentMethods: ['card', 'paypal'],
        threeDSecurePolicy: 'optional',
      },
      reason: 'GBP one-time payments use paypal2.',
      trace: [],
    },
    braintreeResult: { success: paymentApproved, transaction: { id: 'paypal-transaction-1' } },
    transactionStatus: actual === 'processor_declined' ? 'processor_declined' : actual === 'gateway_rejected' ? 'gateway_rejected' : 'submitted_for_settlement',
    demoOutcome: { expected, actual, matched: expected === actual },
    verification: { passed: true, explanation: 'The returned merchant account matches.' },
    currencyVerification: { passed: true, explanation: 'The returned currency matches.' },
    paymentMethodVerification: { passed: true, actualPaymentMethod: 'paypal', explanation: 'The returned payment method matches.' },
    threeDSecureVerification: {
      policy: 'optional',
      applicable: false,
      required: false,
      performed: false,
      status: null,
      liabilityShiftPossible: null,
      liabilityShifted: null,
      passed: true,
      explanation: '3D Secure does not apply to PayPal.',
    },
    auditEventId: 'event-paypal-1',
    audit: { persisted: true },
    ...(error ? { error } : {}),
  };
  return response(status, payload);
}

test('a PayPal decline that matched reads as declined by PayPal, with no liability and no retry', async () => {
  const harness = createClientHarness('authorized', {
    paymentResponse: (body) => paypalPaymentResponse(body, {
      paymentApproved: false,
      expected: 'processor_declined',
      actual: 'processor_declined',
    }),
  });
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);
  await harness.calls.paypalButtonConfig.createOrder();
  await harness.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  await waitFor(() => harness.elements['next-step'].hidden === false);

  assert.equal(harness.elements['verification-title'].textContent, 'Matched the plan: Braintree declined this as planned.');
  assert.match(harness.elements['checkout-status'].textContent, /^Declined by PayPal as planned\. No payment was approved/);
  assert.equal(harness.elements['checkout-status'].textContent.includes('by the bank'), false);
  assert.equal(harness.elements['liability-shifted-proof'].textContent, 'Not applicable');
  assert.equal(harness.elements['liability-shift-possible-proof'].textContent, 'Not applicable');
  assert.equal(harness.elements['three-d-secure-policy-proof'].textContent, 'Not applicable to PayPal');
  assert.equal(harness.elements['next-step-copy'].textContent, 'Nothing was approved, so there is nothing to capture or refund.');
  assert.equal(harness.elements['next-step-link'].textContent, 'Run the approved purchase');
  assert.equal(harness.elements['next-step-secondary-link'].hidden, false);
  assert.equal(harness.elements['next-step-secondary-link'].textContent, 'Open this payment in Activity');
  assert.equal(harness.elements['inspector-state'].textContent, 'As planned');
});

test('a PayPal rejection that matched reads as rejected by Braintree', async () => {
  const harness = createClientHarness('authorized', {
    paymentResponse: (body) => paypalPaymentResponse(body, {
      paymentApproved: false,
      expected: 'gateway_rejected',
      actual: 'gateway_rejected',
    }),
  });
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'gateway_rejected';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);
  await harness.calls.paypalButtonConfig.createOrder();
  await harness.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  await waitFor(() => harness.elements['next-step'].hidden === false);

  assert.equal(harness.elements['verification-title'].textContent, 'Matched the plan: Braintree rejected this as planned.');
  assert.match(harness.elements['checkout-status'].textContent, /^Rejected by Braintree as planned\./);
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '5001.00');
  assert.equal(harness.elements['next-step-link'].textContent, 'Run the approved purchase');
});

test('a PayPal decline that Braintree approves is Different from the plan, never Confirmed', async () => {
  const harness = createClientHarness('authorized', {
    paymentResponse: (body) => paypalPaymentResponse(body, {
      status: 422,
      paymentApproved: true,
      expected: 'processor_declined',
      actual: 'approved',
      success: false,
      error: {
        code: 'UNEXPECTED_DEMO_OUTCOME',
        message: 'Braintree approved this payment, but the plan was Declined by PayPal. Do not retry this transaction.',
      },
    }),
  });
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);
  await harness.calls.paypalButtonConfig.createOrder();
  await harness.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  await waitFor(() => harness.elements['verification-title'].textContent !== '');

  assert.equal(harness.elements['verification-title'].textContent, 'Different from the plan');
  assert.match(harness.elements['verification-copy'].textContent, /Do not retry/);
  assert.equal(harness.elements['checkout-status'].textContent, 'Braintree approved this payment, but the plan was Declined by PayPal. Do not retry this transaction.');
  assert.equal(harness.elements['inspector-state'].textContent, 'Different from the plan');
  assert.equal(harness.elements['liability-shifted-proof'].textContent, 'Not applicable');
});

test('switching from PayPal tears down both buttons and the message', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalMessageRenders.length === 1);
  const closesBefore = harness.calls.paypalButtonCloses;

  harness.elements['payment-method-paypal'].checked = false;
  harness.elements['payment-method-card'].checked = true;
  await harness.elements['payment-method-card'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);

  assert.ok(harness.calls.paypalButtonCloses >= closesBefore + 2);
  assert.equal(harness.elements['paypal-button'].children.length, 0);
  assert.equal(harness.elements['paypal-paylater-button'].children.length, 0);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.elements['paypal-messages'].hidden, true);
  assert.equal(harness.elements['paypal-messages'].children.length, 0);
});

test('recurring PayPal stays approved-only and gets no Pay Later button or message', async () => {
  const harness = createClientHarness('route-mismatch');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);

  assert.equal(harness.elements['expected-outcome'].value, 'approved');
  assert.equal(harness.elements['expected-outcome'].disabled, true);
  assert.deepEqual(fundingSourcesOf(harness), ['paypal']);
  assert.equal(harness.calls.paypalPayLaterRenders, 0);
  assert.equal(harness.calls.paypalMessageRenders.length, 0);
  assert.equal(harness.elements['paypal-paylater-button'].hidden, true);
  assert.equal(harness.calls.paypalLoadOptions.at(-1)['enable-funding'], undefined);
  assert.equal(harness.calls.paypalLoadOptions.at(-1).components, undefined);
  assert.equal(harness.calls.paypalLoadOptions.at(-1)['buyer-country'], 'GB');
});

test('the PayPal vault flow uses a billing agreement and offers a one-time charge that needs device data', async () => {
  const harness = createClientHarness('route-mismatch');
  await waitFor(() => harness.calls.hostedFields === 1);

  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);

  assert.equal(harness.calls.paypalLoadOptions.at(-1).vault, true);
  assert.equal(harness.calls.paypalLoadOptions.at(-1).intent, 'tokenize');
  assert.equal(
    typeof harness.calls.paypalButtonConfig.createBillingAgreement,
    'function'
  );
  assert.equal(harness.calls.paypalButtonConfig.createOrder, undefined);

  await harness.calls.paypalButtonConfig.createBillingAgreement();
  assert.deepEqual(harness.calls.paypalCreates.at(-1), {
    flow: 'vault',
    billingAgreementDescription: 'Merchant & Co. Sandbox recurring billing agreement',
  });
  await harness.calls.paypalButtonConfig.onApprove({
    billingToken: 'sandbox-billing-token',
  });

  const startRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/recurring/start'
  );
  assert.equal(startRequest.body.paymentMethod, 'paypal');
  assert.equal(startRequest.body.nonce, 'test-paypal-payment-method-reference');
  assert.equal(harness.elements['run-vault-one-time'].hidden, false);
  assert.match(
    harness.elements['run-vault-one-time'].textContent,
    /one-time payment with this PayPal account/
  );
  assert.match(
    harness.elements['recurring-action-status'].textContent,
    /PayPal account is saved/i
  );
});

// Saves a PayPal account for recurring billing, as far as the one-time action button.
async function savePayPalForVault(harness) {
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2);
  await choosePayPal(harness);
  await harness.calls.paypalButtonConfig.createBillingAgreement();
  await harness.calls.paypalButtonConfig.onApprove({ billingToken: 'sandbox-billing-token' });
  await waitFor(() => harness.elements['run-vault-one-time'].hidden === false);
}

function vaultOneTimeRequestFor(harness) {
  return harness.calls.requests.findLast(
    (request) => request.url.startsWith('/api/demo/recurring/events/') && request.url.endsWith('/one-time')
  );
}

test('a saved PayPal account one-time charge sends its device data with the request', async () => {
  const harness = createClientHarness('route-mismatch', {
    vaultOneTimeNeedsDeviceData: true,
    deviceData: 'device-data-vault',
  });
  await savePayPalForVault(harness);

  await harness.elements['run-vault-one-time'].dispatch('click');
  await waitFor(() => harness.calls.vaultOneTime === 1);

  const tokenRequest = harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/client-token' &&
      request.body?.paymentType === 'one_time' &&
      request.body?.paymentMethod === 'paypal'
  );
  assert.ok(tokenRequest, 'device data is collected with a one-time PayPal client token');
  const oneTimeRequest = vaultOneTimeRequestFor(harness);
  assert.equal(oneTimeRequest.method, 'POST');
  assert.deepEqual(oneTimeRequest.body, { deviceData: 'device-data-vault' });
});

test('when the PayPal device-data token fails, the one-time request has no device data and the server refusal is shown', async () => {
  const harness = createClientHarness('route-mismatch', {
    vaultOneTimeNeedsDeviceData: true,
    paypalOneTimeTokenFails: true,
  });
  await savePayPalForVault(harness);

  await harness.elements['run-vault-one-time'].dispatch('click');
  await waitFor(() => harness.calls.vaultOneTime === 1);

  const oneTimeRequest = vaultOneTimeRequestFor(harness);
  assert.equal(oneTimeRequest.body, null, 'no deviceData field is sent');
  await waitFor(() => /device-data collection/.test(harness.elements['recurring-action-status'].textContent));
  assert.match(
    harness.elements['recurring-action-status'].textContent,
    /does not run a non-recurring PayPal vault charge without device-data collection/
  );
});

test('finishing a payment moves focus to the result when focus was lost', async () => {
  const { calls, elements, document } = createClientHarness('authorized');
  await waitFor(() => calls.hostedFields === 1);

  // Disabling the run button drops focus; the harness models that as no focused element.
  document.activeElement = null;
  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(elements['checkout-status'].focusCount, 1);
  assert.equal(elements['inspector-state'].textContent, 'Authorised');
  assert.equal(elements['inspector-state-glyph'].textContent, '✓');
});

test('finishing a payment leaves focus alone when the presenter has moved to another control', async () => {
  const { calls, elements, document } = createClientHarness('authorized');
  await waitFor(() => calls.hostedFields === 1);

  document.activeElement = elements.amount;
  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(elements['checkout-status'].focusCount, undefined);
});

test('a recurring refusal shows a plain message, and its raw detail only in the Technical view', async () => {
  const harness = createClientHarness('authorized', {
    recurringStartFailure: {
      success: false,
      error: {
        code: 'PLAN_NOT_FOUND',
        message: 'That subscription plan is not available any more. Refresh the page and choose a plan again.',
        technicalDetail: 'Subscription plan smoke-jpy-monthly is not available in the current catalog.',
      },
      retrySafe: true,
    },
  });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2);

  await harness.elements['demo-payment-form'].dispatch('submit');

  const status = harness.elements['checkout-status'];
  assert.match(status.textContent, /not available any more/);
  assert.doesNotMatch(status.textContent, /smoke-jpy-monthly/);
  const technical = status.children.find((child) => child.dataset?.audience === 'technical');
  assert.ok(technical, 'the raw detail is rendered for the Technical view');
  assert.match(technical.textContent, /smoke-jpy-monthly is not available/);
});

test('runner progress advances from route preview to card entry and verification', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);

  const [choose, preview, pay, verify] = harness.runnerSteps;
  assert.equal(choose.classList.values.has('is-complete'), true);
  assert.equal(preview.classList.values.has('is-complete'), true);
  assert.equal(pay.classList.values.has('is-current'), true);
  assert.equal(pay.attributes.get('aria-current'), 'step');
  assert.equal(verify.classList.values.has('is-current'), false);

  await harness.elements['demo-payment-form'].dispatch('submit');

  assert.equal(pay.classList.values.has('is-complete'), true);
  assert.equal(pay.classList.values.has('is-current'), false);
  assert.equal(verify.classList.values.has('is-current'), true);
  assert.equal(verify.attributes.get('aria-current'), 'step');
});

test('route mismatch blocks implicit resubmission until Hosted Fields is rebuilt by a fresh preview', async () => {
  const { calls, elements } = createClientHarness('route-mismatch');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  assert.equal(calls.payment, 1);
  assert.equal(elements['run-payment'].disabled, true);
  assert.match(elements['checkout-status'].textContent, /Do not retry/i);

  await elements['demo-payment-form'].dispatch('submit');
  assert.equal(calls.payment, 1);
  assert.match(elements['checkout-status'].textContent, /Check the payment again/i);

  await elements['preview-route'].dispatch('click');
  assert.equal(calls.hostedFields, 2);
  assert.equal(elements['run-payment'].disabled, false);
});

test('ambiguous or unaudited payment outcomes require a fresh preview before resubmission', async (t) => {
  for (const outcome of ['gateway-error', 'network-error', 'audit-warning']) {
    await t.test(outcome, async () => {
      const { calls, elements } = createClientHarness(outcome);
      await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

      await elements['demo-payment-form'].dispatch('submit');
      assert.equal(calls.payment, 1);
      assert.equal(elements['run-payment'].disabled, true);
      assert.match(elements['checkout-status'].textContent, /Do not retry/i);

      await elements['demo-payment-form'].dispatch('submit');
      assert.equal(calls.payment, 1);
    });
  }
});

test('a pre-sale inspection outage stays safely retryable without rebuilding the route', async () => {
  const { calls, elements } = createClientHarness('inspection-unavailable');
  await waitFor(() => calls.hostedFields === 1);

  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(calls.payment, 1);
  assert.match(elements['checkout-status'].textContent, /No transaction was requested/);
  assert.doesNotMatch(elements['checkout-status'].textContent, /Do not retry/);
  assert.equal(elements['run-payment'].disabled, false);

  await elements['demo-payment-form'].dispatch('submit');
  assert.equal(calls.payment, 2);
});

test('currency changes apply discovered precision, range, symbol, and fixed demo amount', async () => {
  const { calls, elements } = createClientHarness('route-mismatch');
  await waitFor(() => calls.hostedFields === 1);

  elements.currency.value = 'JPY';
  await elements.currency.dispatch('change');

  assert.equal(elements.amount.min, '1');
  assert.equal(elements.amount.max, '1999');
  assert.equal(elements.amount.step, '1');
  assert.equal(elements.amount.value, '237');
  assert.equal(elements['currency-prefix'].textContent, '¥');
  assert.equal(elements['demo-rate'].textContent, '1 GBP = 191 JPY');
  assert.equal(elements.amount.attributes.get('inputmode'), 'numeric');
  assert.equal(calls.preview, 2);
});

test('sandbox failure choices lock the exact per-currency trigger amount and are labelled as non-FX', async () => {
  const { calls, elements } = createClientHarness('expected-decline');
  await waitFor(() => calls.hostedFields === 1);

  elements['expected-outcome'].value = 'processor_declined';
  await elements['expected-outcome'].dispatch('change');

  assert.equal(elements.amount.value, '2001.00');
  assert.equal(elements.amount.min, '2001.00');
  assert.equal(elements.amount.max, '2001.00');
  assert.equal(elements.amount.readOnly, true);
  assert.equal(elements['sandbox-outcome-notice'].hidden, false);
  assert.match(elements['demo-rate'].textContent, /fixed Sandbox test amount/);
  assert.match(elements['run-payment-label'].textContent, /bank decline/i);

  elements.currency.value = 'JPY';
  await elements.currency.dispatch('change');
  assert.equal(elements.amount.value, '2001');
  assert.equal(elements.amount.step, '1');

  elements.currency.value = 'GBP';
  await elements.currency.dispatch('change');
  await elements['demo-payment-form'].dispatch('submit');

  const paymentRequest = calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(paymentRequest.body.expectedOutcome, 'processor_declined');
  assert.equal(paymentRequest.body.amount, '2001.00');
  assert.match(elements['checkout-status'].textContent, /as planned/i);
  assert.match(elements['checkout-status'].textContent, /No payment was approved/i);

  elements['expected-outcome'].value = 'approved';
  await elements['expected-outcome'].dispatch('change');
  assert.equal(elements.amount.value, '10.00');
  assert.equal(elements.amount.readOnly, false);
  assert.equal(elements['sandbox-outcome-notice'].hidden, true);
  assert.equal(elements['demo-rate'].textContent, '1 GBP = 1 GBP');
});

test('authorize-only is included in request state and reports an authorization distinctly', async () => {
  const { calls, elements } = createClientHarness('authorized');
  await waitFor(() => calls.hostedFields === 1);

  elements['transaction-mode'].value = 'authorize_only';
  await elements['transaction-mode'].dispatch('change');
  await waitFor(() => calls.hostedFields === 2);
  assert.match(elements['run-payment-label'].textContent, /authorise/i);

  await elements['demo-payment-form'].dispatch('submit');
  const paymentRequest = calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
  assert.equal(paymentRequest.body.transactionMode, 'authorize_only');
  assert.equal(elements['inspector-state'].textContent, 'Authorised');
  assert.match(elements['checkout-status'].textContent, /Authorised, not yet captured/i);
});

test('Model A vaults once, starts the first cycle, and follows up using only the audit event path', async () => {
  const { calls, elements } = createClientHarness('route-mismatch');
  await waitFor(() => calls.hostedFields === 1);

  elements['transaction-mode'].value = 'authorize_only';
  elements['expected-outcome'].value = 'processor_declined';
  elements.amount.value = '2001.00';
  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2 && !elements['run-payment'].disabled);

  assert.equal(elements['transaction-mode'].value, 'submit_for_settlement');
  assert.equal(elements['transaction-mode'].disabled, true);
  assert.equal(elements['expected-outcome'].value, 'approved');
  assert.equal(elements['expected-outcome'].disabled, true);
  assert.equal(elements.amount.value, '10.00');
  assert.equal(elements['recurring-options'].hidden, false);
  assert.equal(elements['recurring-notice'].hidden, false);
  assert.equal(elements['merchant-managed-copy'].hidden, false);
  assert.equal(elements['braintree-subscription-copy'].hidden, true);
  assert.match(elements['run-payment-label'].textContent, /take first payment/i);

  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(calls.payment, 0);
  assert.equal(calls.recurringStart, 1);
  const startRequest = calls.requests.findLast(
    (request) => request.url === '/api/demo/recurring/start'
  );
  assert.equal(startRequest.method, 'POST');
  assert.equal(startRequest.body.paymentType, 'recurring');
  assert.equal(startRequest.body.amount, '10.00');
  assert.equal(startRequest.body.transactionMode, 'submit_for_settlement');
  assert.equal(startRequest.body.expectedOutcome, 'approved');
  assert.equal(startRequest.body.recurringModel, 'merchant_managed');
  assert.equal(startRequest.body.planId, null);
  assert.equal(startRequest.body.nonce, 'three-d-secure-upgraded-reference');
  assert.equal(Object.hasOwn(startRequest.body, 'paymentMethodNonce'), false);
  assert.equal(Object.hasOwn(startRequest.body, 'merchantAccountId'), false);
  assert.equal(Object.hasOwn(startRequest.body, 'customerId'), false);
  assert.equal(elements['recurring-actions'].hidden, false);
  assert.equal(elements['run-next-cycle'].hidden, false);
  assert.equal(elements['run-vault-one-time'].hidden, false);
  assert.equal(elements['refresh-subscription'].hidden, true);
  assert.equal(elements['cancel-subscription'].hidden, true);
  assert.equal(elements['recurring-model-proof'].textContent, 'You run the billing schedule');
  assert.equal(elements['transaction-source-code'].textContent, 'recurring_first');
  assert.equal(elements['transaction-source-proof'].textContent, 'First payment of a recurring series (customer present)');
  assert.equal(
    elements['three-d-secure-scope-proof'].textContent,
    'Saving the card for recurring billing'
  );

  await elements['run-next-cycle'].dispatch('click');
  assert.equal(calls.nextCycle, 1);
  assert.equal(elements['transaction-source-code'].textContent, 'recurring');
  assert.equal(elements['inspector-state'].textContent, 'Next cycle paid');

  await elements['run-vault-one-time'].dispatch('click');
  assert.equal(calls.vaultOneTime, 1);
  assert.equal(elements['inspector-state'].textContent, 'Same card, other account');

  const actionRequests = calls.requests.filter((request) =>
    request.url.startsWith('/api/demo/recurring/events/recurring-event-1/')
  );
  assert.deepEqual(
    actionRequests.map(({ url, method, body }) => ({ url, method, body })),
    [
      {
        url: '/api/demo/recurring/events/recurring-event-1/next-cycle',
        method: 'POST',
        body: null,
      },
      {
        url: '/api/demo/recurring/events/recurring-event-1/one-time',
        method: 'POST',
        body: null,
      },
    ]
  );
});

test('Model A presents required vault setup proof without claiming transaction authentication', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    threeDSecurePolicy: 'required',
  });
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2 && !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(calls.recurringStart, 1);
  assert.equal(
    elements['three-d-secure-scope-proof'].textContent,
    'Saving the card for recurring billing'
  );
  assert.equal(
    elements['verification-title'].textContent,
    'Confirmed: the card was saved as planned'
  );
  assert.match(elements['verification-copy'].textContent, /recurring mandate/i);
  assert.match(elements['verification-copy'].textContent, /not this transaction/i);
  assert.doesNotMatch(
    elements['verification-title'].textContent,
    /card \+ 3D Secure verified/i
  );

  await elements['run-next-cycle'].dispatch('click');
  assert.equal(calls.nextCycle, 1);
  assert.equal(
    elements['verification-title'].textContent,
    'Confirmed: the card was saved as planned'
  );
  assert.match(elements['verification-copy'].textContent, /not this transaction/i);
});

test('Model B submits the selected currency plan and exposes status and cancellation actions', async () => {
  const { calls, elements } = createClientHarness('route-mismatch');
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2);
  elements['recurring-model'].value = 'braintree_subscription';
  elements.amount.value = '77.00';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 3 && !elements['run-payment'].disabled);

  assert.equal(elements['plan-field'].hidden, false);
  assert.equal(elements['plan-id'].value, 'gbp-monthly');
  assert.equal(elements['plan-id'].disabled, false);
  assert.equal(elements.amount.value, '10.00');
  assert.equal(elements.amount.readOnly, true);
  assert.match(elements['plan-availability'].textContent, /1 plan available for GBP/);
  assert.equal(elements['merchant-managed-copy'].hidden, true);
  assert.equal(elements['braintree-subscription-copy'].hidden, false);
  assert.match(elements['run-payment-label'].textContent, /start subscription/i);

  await elements['demo-payment-form'].dispatch('submit');

  const startRequest = calls.requests.findLast(
    (request) => request.url === '/api/demo/recurring/start'
  );
  assert.equal(startRequest.body.recurringModel, 'braintree_subscription');
  assert.equal(startRequest.body.planId, 'gbp-monthly');
  assert.equal(startRequest.body.amount, '10.00');
  assert.equal(startRequest.body.nonce, 'three-d-secure-upgraded-reference');
  assert.equal(elements['run-next-cycle'].hidden, true);
  assert.equal(elements['run-vault-one-time'].hidden, false);
  assert.equal(elements['refresh-subscription'].hidden, false);
  assert.equal(elements['cancel-subscription'].hidden, false);
  assert.equal(
    elements['recurring-model-proof'].textContent,
    'Braintree runs the billing schedule'
  );
  assert.equal(
    elements['three-d-secure-scope-proof'].textContent,
    'Braintree subscription'
  );
  assert.equal(
    elements['verification-title'].textContent,
    'Confirmed: Braintree processed this as planned'
  );
  assert.match(
    elements['verification-copy'].textContent,
    /No transaction-level 3D Secure authentication was recorded/i
  );

  await elements['refresh-subscription'].dispatch('click');
  assert.equal(calls.subscriptionStatus, 1);
  assert.match(elements['recurring-action-status'].textContent, /Next billing date/);
  assert.equal(
    elements['three-d-secure-scope-proof'].textContent,
    'Braintree subscription'
  );
  assert.doesNotMatch(elements['verification-title'].textContent, /3D Secure verified/i);

  await elements['cancel-subscription'].dispatch('click');
  assert.equal(calls.subscriptionCancel, 1);
  assert.equal(calls.confirmations.length, 1);
  assert.match(calls.confirmations[0], /Future billing cycles will stop/);
  assert.equal(elements['cancel-subscription'].hidden, true);
  assert.equal(elements['inspector-state'].textContent, 'Subscription cancelled');

  const statusRequest = calls.requests.findLast(
    (request) => request.url ===
      '/api/demo/recurring/subscriptions/subscription-event-1'
  );
  assert.deepEqual(
    { method: statusRequest.method, body: statusRequest.body },
    { method: 'GET', body: null }
  );
  const cancelRequest = calls.requests.findLast(
    (request) => request.url ===
      '/api/demo/recurring/subscriptions/subscription-event-1/cancel'
  );
  assert.deepEqual(
    { method: cancelRequest.method, body: cancelRequest.body },
    { method: 'POST', body: null }
  );
});

test('dismissing subscription cancellation leaves Braintree untouched', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    confirmCancellation: false,
  });
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2);
  elements['recurring-model'].value = 'braintree_subscription';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 3 && !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');

  await elements['cancel-subscription'].dispatch('click');

  assert.equal(calls.confirmations.length, 1);
  assert.equal(calls.subscriptionCancel, 0);
  assert.match(elements['recurring-action-status'].textContent, /not changed/i);
  assert.equal(elements['cancel-subscription'].hidden, false);
});

test('Model B fails closed with the exact no-plan state while Model A remains usable', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    planOptions: [],
  });
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2);
  elements['recurring-model'].value = 'braintree_subscription';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 3);

  assert.equal(elements['plan-id'].value, '');
  assert.equal(elements['plan-id'].options[0].textContent, 'No plan available');
  assert.equal(elements['plan-availability'].textContent, 'No plan available');
  assert.equal(elements['run-payment'].disabled, true);
  await elements['demo-payment-form'].dispatch('submit');
  assert.equal(calls.recurringStart, 0);
  assert.match(elements['checkout-status'].textContent, /No plan for GBP/);

  elements['recurring-model'].value = 'merchant_managed';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 4 && !elements['run-payment'].disabled);
  assert.match(elements['run-payment-label'].textContent, /take first payment/i);
});

test('a terminal live subscription status hides cancellation and exposes its Sandbox record', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    subscriptionStatus: 'Expired',
  });
  await waitFor(() => calls.hostedFields === 1);

  await choosePaymentType(elements, 'recurring');
  await waitFor(() => calls.hostedFields === 2);
  elements['recurring-model'].value = 'braintree_subscription';
  await elements['recurring-model'].dispatch('change');
  await waitFor(() => calls.hostedFields === 3 && !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');

  assert.equal(elements['cancel-subscription'].hidden, false);
  await elements['refresh-subscription'].dispatch('click');

  assert.equal(calls.subscriptionStatus, 1);
  assert.equal(elements['cancel-subscription'].hidden, true);
  assert.equal(elements['control-panel-link'].hidden, false);
  assert.equal(
    elements['control-panel-link'].href,
    'https://sandbox.braintreegateway.com/merchants/test/subscriptions/subscription-1'
  );
});

test('an unavailable catalog at page load disables the runner without making an automatic API call', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    catalogAvailable: false,
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(calls.preview, 0);
  assert.equal(calls.token, 0);
  assert.equal(elements.currency.disabled, true);
  assert.equal(elements['payment-type-recurring'].disabled, true);
  assert.equal(elements['preview-route'].disabled, true);
  assert.equal(elements['run-payment'].disabled, true);
  assert.match(elements['checkout-status'].textContent, /isn't reachable/i);
  assert.equal(elements['inspector-state'].textContent, 'Unavailable');
});

test('a CATALOG_UNAVAILABLE preview response fails closed before token setup', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', {
    catalogUnavailableAt: 'preview',
  });

  await waitFor(() => elements['inspector-state'].textContent === 'Unavailable');

  assert.equal(calls.preview, 1);
  assert.equal(calls.token, 0);
  assert.equal(calls.hostedFields, 0);
  assert.equal(elements.currency.disabled, true);
  assert.equal(elements['preview-route'].disabled, true);
  assert.match(elements['checkout-status'].textContent, /discovery is unavailable/i);
});

test('catalog refresh posts to the discovery endpoint and reloads after success', async () => {
  const { calls, refreshButton, refreshStatus } = createClientHarness(
    'route-mismatch',
    { catalogAvailable: false }
  );

  await refreshButton.dispatch('click');

  assert.equal(calls.refresh, 1);
  assert.equal(calls.reload, 1);
  assert.match(refreshStatus.textContent, /Accounts reloaded/i);
  assert.equal(refreshButton.disabled, false);
});

test('a failed catalog refresh immediately invalidates stale routing and catalog UI', async () => {
  const {
    calls,
    elements,
    refreshButton,
    refreshStatus,
    staleCatalogContent,
  } = createClientHarness(
    'route-mismatch',
    { refreshOutcome: 'unavailable' }
  );
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);
  assert.match(elements['account-summary'].textContent, /GBP one-time account/);

  await refreshButton.dispatch('click');

  assert.equal(calls.refresh, 1);
  assert.equal(calls.reload, 0);
  assert.equal(elements.currency.disabled, true);
  assert.equal(elements['payment-type-recurring'].disabled, true);
  assert.equal(elements.amount.disabled, true);
  assert.equal(elements['preview-route'].disabled, true);
  assert.equal(elements['run-payment'].disabled, true);
  assert.equal(elements['account-summary'].textContent, 'No accounts loaded');
  assert.equal(elements['intent-summary'].textContent, '—');
  assert.equal(elements['request-json'].textContent, '{}');
  assert.equal(elements['trace-count'].textContent, '0 checks');
  assert.equal(elements['result-json'].textContent, 'No payment has been sent.');
  assert.equal(elements['inspector-state'].textContent, 'Unavailable');
  assert.ok(staleCatalogContent.every((element) => element.hidden));
  assert.match(elements['checkout-status'].textContent, /prior catalog was discarded/i);
  assert.match(refreshStatus.textContent, /prior catalog was discarded/i);
  assert.equal(refreshButton.disabled, false);
});

test('a refresh network failure also invalidates the current catalog presentation', async () => {
  const {
    calls,
    elements,
    refreshButton,
    refreshStatus,
    staleCatalogContent,
  } = createClientHarness(
    'route-mismatch',
    { refreshOutcome: 'network-error' }
  );
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await refreshButton.dispatch('click');

  assert.equal(calls.reload, 0);
  assert.equal(elements.currency.disabled, true);
  assert.equal(elements['run-payment'].disabled, true);
  assert.equal(elements['account-summary'].textContent, 'No accounts loaded');
  assert.equal(elements['inspector-state'].textContent, 'Unavailable');
  assert.ok(staleCatalogContent.every((element) => element.hidden));
  assert.match(elements['checkout-status'].textContent, /could not finish/i);
  assert.match(refreshStatus.textContent, /could not finish/i);
});

test('switching an approved Card intent to PayPal preserves the entered payment amount', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);
  harness.elements.amount.value = '27.35';
  await harness.elements.amount.dispatch('input');
  await choosePayPal(harness);
  assert.equal(harness.elements.amount.value, '27.35');
  await harness.calls.paypalButtonConfig.createOrder();
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '27.35');
  await harness.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  const request = harness.calls.requests.findLast((item) => item.url === '/api/demo/payments/one-time');
  assert.equal(request.body.amount, '27.35');
  assert.equal(request.body.currency, 'GBP');
});

test('switching a failure demonstration to PayPal keeps its outcome and Sandbox trigger amount', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 2);
  assert.equal(harness.elements.amount.value, '2001.00');
  await choosePayPal(harness);
  assert.equal(harness.elements['expected-outcome'].value, 'processor_declined');
  assert.equal(harness.elements.amount.value, '2001.00');
  await harness.calls.paypalButtonConfig.createOrder();
  assert.equal(harness.calls.paypalCreates.at(-1).amount, '2001.00');
});

test('Card and PayPal setup stop when authorization returns a changed or missing route', async (t) => {
  const changes = {
    account: (route) => ({ ...route, account: { ...route.account, merchantAccountId: 'changed-account' } }),
    policy: (route) => ({ ...route, account: { ...route.account, threeDSecurePolicy: 'required' } }),
    currency: (route) => ({ ...route, intent: { ...route.intent, currency: 'JPY' } }),
    missing: () => null,
  };
  for (const method of ['card', 'paypal']) {
    for (const [change, transform] of Object.entries(changes)) {
      await t.test(`${method}: ${change}`, async () => {
        let changed = true;
        const harness = createClientHarness('authorized', {
          tokenRoute: (route, body) => changed && body.paymentMethod === method ? transform(route) : route,
        });
        if (method === 'paypal') {
          await waitFor(() => harness.calls.hostedFields === 1);
          harness.elements['payment-method-card'].checked = false;
          harness.elements['payment-method-paypal'].checked = true;
          await harness.elements['payment-method-paypal'].dispatch('change');
        }
        await waitFor(() => harness.elements['inspector-state'].textContent === 'Check again');
        assert.equal(harness.calls.clientCreates.length, method === 'card' ? 0 : 1);
        assert.equal(harness.calls.paypalCheckout, 0);
        assert.equal(harness.elements['run-payment'].disabled, true);
        await harness.elements['demo-payment-form'].dispatch('submit');
        assert.equal(harness.calls.payment, 0);
        assert.equal(harness.calls.recurringStart, 0);
        changed = false;
        await harness.elements['preview-route'].dispatch('click');
        await waitFor(() => method === 'card' ? harness.calls.hostedFields === 1 : harness.calls.paypalRenders === 1);
        assert.equal(harness.elements['run-payment'].disabled, false);
      });
    }
  }
});

test('a card SDK that fails to load says Checkout didn\'t load, not a bank-check or account state', async () => {
  const harness = createClientHarness('authorized', { hostedFieldsAvailable: false });
  await waitFor(() => harness.elements['inspector-state'].textContent === "Checkout didn't load");

  assert.equal(harness.calls.hostedFields, 0);
  assert.equal(harness.elements['run-payment'].disabled, true);
  assert.match(harness.elements['checkout-status'].textContent, /secure card fields could not load/i);
});

test('a PayPal SDK that fails to load says Checkout didn\'t load and never renders the button', async () => {
  const harness = createClientHarness('authorized', { paypalAvailable: false });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);
  await choosePayPal(harness).catch(() => undefined);
  await waitFor(() => harness.elements['inspector-state'].textContent === "Checkout didn't load");

  assert.equal(harness.calls.paypalRenders, 0);
  assert.match(harness.elements['checkout-status'].textContent, /PayPal component could not load/i);
});

test('required-policy Card subscriptions are blocked before authorization and recover with Model A or PayPal', async () => {
  const harness = createClientHarness('authorized', { threeDSecurePolicy: 'required' });
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2);
  assert.equal(harness.elements['recurring-model'].options[1].disabled, true);
  assert.equal(harness.elements['recurring-availability'].hidden, false);
  const tokenCount = harness.calls.token;
  harness.elements['recurring-model'].value = 'braintree_subscription';
  await harness.elements['recurring-model'].dispatch('change');
  await waitFor(() => harness.elements['inspector-state'].textContent === 'Not available on this account');
  assert.notEqual(harness.elements['inspector-state'].textContent, "Checkout didn't load", 'a blocked subscription is not an SDK failure');
  assert.equal(harness.calls.token, tokenCount);
  assert.equal(harness.elements['card-fields'].disabled, true);
  assert.equal(harness.elements['run-payment'].disabled, true);
  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.equal(harness.calls.recurringStart, 0);
  assert.equal(harness.calls.threeDSecureVerifications.length, 0);
  assert.match(harness.elements['checkout-status'].textContent, /You run the billing schedule/);

  harness.elements['recurring-model'].value = 'merchant_managed';
  await harness.elements['recurring-model'].dispatch('change');
  await waitFor(() => harness.calls.hostedFields === 3 && !harness.elements['run-payment'].disabled);
  await choosePayPal(harness);
  assert.equal(harness.elements['recurring-model'].options[1].disabled, false);
  assert.equal(harness.elements['recurring-availability'].hidden, true);
  harness.elements['recurring-model'].value = 'braintree_subscription';
  await harness.elements['recurring-model'].dispatch('change');
  await waitFor(() => harness.calls.paypalRenders === 2);
  await harness.calls.paypalButtonConfig.createBillingAgreement();
  await harness.calls.paypalButtonConfig.onApprove({ billingToken: 'sandbox-billing-token' });
  assert.equal(harness.calls.recurringStart, 1);
});

test('a returned payment that matches the plan shows every check in an expected-vs-returned table', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => calls.payment === 1 && !elements['expected-returned'].hidden);

  const rows = elements['expected-returned-rows'].children;
  assert.deepEqual(
    rows.map((row) => row.dataset.state),
    ['match', 'match', 'match', 'neutral'],
    'an optional bank check is shown as not required, not as a mismatch'
  );
  assert.equal(elements['expected-returned-summary'].textContent, 'All checks match the plan.');
  assert.equal(rows[1].dataset.audience, undefined, 'the currency check is a merchant-facing row');
  assert.equal(rows[2].dataset.audience, 'technical', 'the payment method check is technical detail, not a Business row');
  assert.equal(elements['expected-returned-summary'].attributes.has('role'), false);
  assert.equal(elements['verification-title'].textContent, 'Confirmed: Braintree processed this as planned');
  assert.equal(elements['result-details'].open, false, 'the raw Braintree response stays closed by default');
});

test('a returned account that differs from the plan is flagged loudly in the table and the summary', async () => {
  const { calls, elements } = createClientHarness('route-mismatch');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['expected-returned'].hidden);

  const [merchantRow] = elements['expected-returned-rows'].children;
  assert.equal(merchantRow.dataset.state, 'mismatch');
  assert.equal(merchantRow.children[0].textContent, 'Merchant account');
  assert.equal(merchantRow.children[1].children[0].textContent, 'UK Store – GBP');
  assert.equal(merchantRow.children[2].children[0].textContent, 'An account not in your list');
  assert.equal(merchantRow.children[2].children[1].textContent, 'vmUSD', 'the raw ID stays in the technical markup');
  const [mismatchBadge] = merchantRow.children[3].children;
  assert.match(mismatchBadge.className, /\bstatus--failed\b/);
  assert.equal(mismatchBadge.children[0].textContent, '✕', 'the mismatch glyph is visible text, not hidden');
  assert.equal(mismatchBadge.children[1], 'Mismatch', 'the mismatch label is visible text');
  assert.equal(elements['expected-returned-summary'].attributes.get('role'), 'alert');
  assert.match(elements['expected-returned-summary'].textContent, /^Mismatch: Braintree returned a different merchant account than planned/);
  assert.equal(elements['verification-title'].textContent, "Mismatch: Braintree's answer differs from the plan");
  assert.equal(elements['verification-card'].classList.values.has('is-failed'), true);
});

test('an authorised payment points to its Activity row for capture, and a settled payment points to refund', async () => {
  const authorised = createClientHarness('authorized');
  await waitFor(() => authorised.calls.hostedFields === 1 && !authorised.elements['run-payment'].disabled);
  await authorised.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !authorised.elements['next-step'].hidden);

  assert.equal(
    authorised.elements['next-step-copy'].textContent,
    'This payment is authorised but not yet captured. The money is held until you capture it.'
  );
  assert.equal(authorised.elements['next-step-link'].textContent, 'Capture this payment in Activity');
  assert.equal(authorised.elements['next-step-link'].href, '/demo/log#event-event-authorized-1');

  const settled = createClientHarness('settled-proof');
  await waitFor(() => settled.calls.hostedFields === 1 && !settled.elements['run-payment'].disabled);
  await settled.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !settled.elements['next-step'].hidden);

  assert.equal(settled.elements['next-step-link'].textContent, 'Refund this payment in Activity');
  assert.equal(settled.elements['next-step-link'].href, '/demo/log#event-event-proof-1');
});

test('a submitted payment that is not yet settled offers no capture or refund step', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['expected-returned'].hidden);

  assert.equal(elements['next-step'].hidden, false, 'a waiting-to-settle payment still gets guidance');
  assert.equal(elements['next-step-link'].textContent, 'Open this payment in Activity');
});

test('copy buttons copy the test card number and confirm it visibly', async () => {
  const written = [];
  const { elements } = createClientHarness('route-mismatch', {
    navigator: {
      clipboard: {
        async writeText(text) {
          written.push(text);
        },
      },
    },
  });
  elements['standard-card-number'].textContent = '4111 1111 1111 1111';

  await elements['copy-standard-card'].dispatch('click');
  await waitFor(() => elements['copy-status'].textContent.includes('Copied'));

  assert.deepEqual(written, ['4111 1111 1111 1111']);
  assert.equal(elements['copy-standard-card'].textContent, 'Copied');
  assert.match(elements['copy-status'].textContent, /Paste it into Card number/);
});

test('the bank-check copy button copies whichever test card the selected result shows', async () => {
  const written = [];
  const harness = createClientHarness('route-mismatch', {
    navigator: {
      clipboard: {
        async writeText(text) {
          written.push(text);
        },
      },
    },
  });
  harness.threeDSecureScenarioOptions[0].checked = false;
  const challenge = harness.threeDSecureScenarioOptions[1];
  challenge.checked = true;
  await challenge.dispatch('change');
  assert.equal(harness.elements['three-d-secure-card-number'].textContent, '4000 0000 0000 2503');

  await harness.elements['copy-three-d-secure-card'].dispatch('click');
  await waitFor(() => written.length === 1);
  assert.deepEqual(written, ['4000 0000 0000 2503']);
});

test('copy falls back to a selection and a manual instruction when the clipboard is unavailable', async () => {
  const { elements } = createClientHarness('route-mismatch');
  elements['dispute-card-number'].textContent = '4023 8984 9398 8028';

  await elements['copy-dispute-card'].dispatch('click');
  await waitFor(() => elements['copy-status'].textContent.includes('not available'));

  assert.match(elements['copy-status'].textContent, /4023 8984 9398 8028/);
  assert.match(elements['copy-status'].textContent, /Ctrl\+C or Cmd\+C/);
  assert.equal(elements['copy-dispute-card'].textContent, '');
});

test('presenter notes start closed and open from the Presenter menu hash, closing with their own button', async () => {
  const closed = createClientHarness('route-mismatch');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed.elements['presenter-notes'].hidden, true);

  const opened = createClientHarness('route-mismatch', { hash: '#presenter-notes' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opened.elements['presenter-notes'].hidden, false);

  await opened.elements['presenter-notes-close'].dispatch('click');
  assert.equal(opened.elements['presenter-notes'].hidden, true);
});

test('presets: the purchase is the default, a PayPal preset selects PayPal, and a card preset switches back', async () => {
  const presets = [
    { scenarioId: 'gbp-one-time', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', paymentMethod: 'card' },
    { scenarioId: 'gbp-paypal', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', paymentMethod: 'paypal' },
  ];
  const harness = createClientHarness('route-mismatch', { presets, paymentMethods: ['card', 'paypal'] });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  const [purchase, paypal] = harness.presets;
  assert.equal(harness.elements['scenario-id'].value, 'gbp-one-time', 'the purchase is the default');

  await paypal.dispatch('click');
  await waitFor(() => harness.calls.paypalRenders >= 1);
  assert.equal(harness.elements['payment-method-paypal'].checked, true);
  assert.equal(harness.elements['payment-method-card'].checked, false);
  assert.equal(paypal.attributes.get('aria-pressed'), 'true');

  await purchase.dispatch('click');
  await waitFor(() => harness.calls.hostedFields >= 2);
  assert.equal(harness.elements['payment-method-card'].checked, true);
  assert.equal(harness.elements['payment-method-paypal'].checked, false);
  assert.equal(purchase.attributes.get('aria-pressed'), 'true');
});

test('a Braintree Subscription preset selects its plan and the recurring model', async () => {
  const presets = [
    { scenarioId: 'gbp-subscription', currency: 'GBP', paymentType: 'recurring', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', recurringModel: 'braintree_subscription', planId: 'gbp-monthly', paymentMethod: 'card' },
  ];
  const harness = createClientHarness('route-mismatch', { presets });
  await waitFor(() => harness.calls.hostedFields === 1);

  await harness.presets[0].dispatch('click');
  await waitFor(() => harness.elements['recurring-model'].value === 'braintree_subscription');
  assert.equal(harness.elements['plan-id'].value, 'gbp-monthly');
  assert.equal(harness.elements['payment-type-recurring'].checked, true);
});

test('choosing a preset puts its full description and exception chip beside Payment details', async () => {
  const presets = [
    { scenarioId: 'gbp-one-time', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', paymentMethod: 'card', subtitle: 'A one-time card payment in GBP.', chip: '' },
    { scenarioId: 'gbp-subscription', currency: 'GBP', paymentType: 'recurring', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', recurringModel: 'braintree_subscription', planId: 'gbp-monthly', paymentMethod: 'card', subtitle: 'Braintree runs the schedule · Plan UK monthly', chip: 'Plan available' },
  ];
  const harness = createClientHarness('route-mismatch', { presets });
  await waitFor(() => harness.calls.hostedFields === 1);
  const [purchase, subscription] = harness.presets;

  await subscription.dispatch('click');
  assert.equal(harness.elements['preset-summary'].textContent, 'Braintree runs the schedule · Plan UK monthly');
  assert.equal(harness.elements['preset-chip'].textContent, 'Plan available');
  assert.equal(harness.elements['preset-chip'].hidden, false);

  await purchase.dispatch('click');
  assert.equal(harness.elements['preset-summary'].textContent, 'A one-time card payment in GBP.');
  assert.equal(harness.elements['preset-chip'].hidden, true);

  // A manual change of currency leaves the presets, so the line returns to the default.
  await harness.elements['currency'].dispatch('change');
  assert.equal(harness.elements['preset-summary'].textContent, 'Routing picks the merchant account automatically.');
});

test('an authorise-then-capture preset uses the authorise-only gateway action', async () => {
  const presets = [
    { scenarioId: 'gbp-authorize-capture', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'authorize_only', expectedOutcome: 'approved', paymentMethod: 'card' },
  ];
  const harness = createClientHarness('route-mismatch', { presets });
  await waitFor(() => harness.calls.hostedFields === 1);

  await harness.presets[0].dispatch('click');
  await waitFor(() => harness.elements['transaction-mode'].value === 'authorize_only');
  assert.equal(harness.elements['run-payment-label'].textContent, 'Check card and authorise');
});

async function submitCardPayment(harness) {
  await harness.elements['demo-payment-form'].dispatch('submit');
  return harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
}

test('device data from the Data Collector on the payment client travels with the one-time request only', async () => {
  const harness = createClientHarness('authorized', { deviceData: 'device-data-fixture-1' });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  assert.equal(harness.calls.dataCollectorCreates.length, 1);
  assert.equal(
    harness.calls.dataCollectorCreates[0].client,
    harness.calls.hostedFieldsCreates[0].client,
    'the Data Collector must come from the same client as the payment'
  );

  const paymentRequest = await submitCardPayment(harness);
  assert.equal(paymentRequest.body.deviceData, 'device-data-fixture-1');
  assert.doesNotMatch(harness.elements['result-json'].textContent, /device-data-fixture/);
  assert.doesNotMatch(harness.elements['request-json'].textContent, /device-data-fixture/);
});

test('without a Data Collector the payment still runs and sends no deviceData field', async () => {
  const harness = createClientHarness('authorized', { dataCollectorAbsent: true });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  const paymentRequest = await submitCardPayment(harness);
  assert.equal(Object.hasOwn(paymentRequest.body, 'deviceData'), false);
  assert.equal(harness.calls.payment, 1);
});

test('Authentication Insight is requested for the routed account and its PSD2 result is shown before the bank check', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'optional',
    regulationEnvironment: 'psd2',
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.deepEqual(harness.calls.tokenizeOptions[0], {
    authenticationInsight: { merchantAccountId: 'paypal2' },
  });
  assert.equal(harness.elements['regulation-environment-copy'].hidden, false);
  assert.match(
    harness.elements['regulation-environment-copy'].textContent,
    /fall under PSD2 strong customer authentication, so the bank check is needed/
  );
});

test('an issuer result Braintree does not report is said plainly, not claimed', async () => {
  const harness = createClientHarness('authorized', { threeDSecurePolicy: 'optional' });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.match(
    harness.elements['regulation-environment-copy'].textContent,
    /did not report whether strong customer authentication rules apply/
  );
});

test('the low-value exemption is offered within the limit and requested only when ticked', async () => {
  const harness = createClientHarness('authorized', {
    threeDSecurePolicy: 'optional',
    lowValueExemptionLimit: '30.00',
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  assert.equal(harness.elements['three-d-secure-exemption-control'].hidden, false);
  harness.elements.amount.value = '45.00';
  await harness.elements.amount.dispatch('input');
  assert.equal(harness.elements['three-d-secure-exemption-control'].hidden, true);

  harness.elements.amount.value = '10.00';
  await harness.elements.amount.dispatch('input');
  await submitCardPayment(harness);
  assert.equal(harness.calls.threeDSecureVerifications[0].requestedExemptionType, undefined);

  harness.elements['three-d-secure-exemption'].checked = true;
  await harness.elements['demo-payment-form'].dispatch('submit');
  assert.equal(
    harness.calls.threeDSecureVerifications.at(-1).requestedExemptionType,
    'low_value'
  );
});

test('a fraud preset turns the bank check off, shows its test card, and keeps the amount editable', async () => {
  const presets = [
    {
      scenarioId: 'gbp-fraud-rejected',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '10.00',
      transactionMode: 'submit_for_settlement',
      expectedOutcome: 'gateway_rejected',
      paymentMethod: 'card',
      fraudCardNumber: '4000111111111511',
    },
  ];
  const harness = createClientHarness('route-mismatch', { presets, threeDSecurePolicy: 'optional' });
  await waitFor(() => harness.calls.hostedFields === 1);

  await harness.presets[0].dispatch('click');
  await waitFor(() => harness.elements['fraud-card-hint'].hidden === false);
  assert.equal(harness.elements['fraud-card-number'].textContent, '4000 1111 1111 1511');
  assert.equal(harness.elements['three-d-secure-panel'].hidden, true);
  assert.equal(harness.elements['three-d-secure-status'].textContent, 'No bank check on this test.');
  assert.equal(harness.elements['expected-outcome'].value, 'gateway_rejected');
  assert.equal(harness.elements.amount.readOnly, false);
  assert.equal(harness.elements.amount.value, '10.00');
});

test('the card proof shows fraud screening, device data and address checks in plain English', async () => {
  const harness = createClientHarness('authorized', {
    transactionFields: {
      riskData: {
        decision: 'Review',
        decisionReasons: ['Velocity'],
        deviceDataCaptured: true,
        fraudServiceProvider: 'test-fraud-provider',
        transactionRiskScore: 42,
      },
      processedWithNetworkToken: false,
      networkTransactionId: 'network-transaction-fixture',
      avsPostalCodeResponseCode: 'N',
      avsStreetAddressResponseCode: 'M',
      cvvResponseCode: 'U',
    },
    deviceData: 'device-data-fixture-2',
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await submitCardPayment(harness);
  assert.equal(harness.elements['card-proof'].hidden, false);
  assert.equal(harness.elements['card-proof-fraud'].textContent, 'Review');
  assert.equal(harness.elements['card-proof-device'].textContent, 'Yes');
  assert.equal(harness.elements['card-proof-network-token'].textContent, 'No');
  assert.equal(harness.elements['card-proof-postal'].textContent, 'No match');
  assert.equal(harness.elements['card-proof-street'].textContent, 'Match');
  assert.equal(harness.elements['card-proof-security-code'].textContent, 'Not verified');
  assert.equal(
    harness.elements['card-proof-stored'].textContent,
    'Customer-initiated: standard payment (nothing extra sent)'
  );
  assert.equal(harness.elements['card-proof-tool'].textContent, 'test-fraud-provider');
  assert.equal(harness.elements['card-proof-network-transaction-id'].textContent, 'network-transaction-fixture');
  assert.doesNotMatch(harness.elements['result-json'].textContent, /device-data-fixture/);
});

test('the card proof says a fraud decision is not reported when Braintree returns none', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  await submitCardPayment(harness);
  assert.equal(harness.elements['card-proof-fraud'].textContent, 'Not reported by Braintree');
  assert.equal(harness.elements['card-proof-device'].textContent, 'Not reported by Braintree');
});

test('the decision trace leads with account names, with raw IDs only in the Technical view', async () => {
  const trace = [
    {
      account: 'paypal',
      merchantAccountId: 'paypal',
      accountLabel: 'EU Store – EUR',
      result: 'skipped',
      why: 'Skipped EU Store – EUR: it takes EUR, not GBP',
      technicalWhy: 'currency EUR ≠ GBP',
    },
    {
      account: 'paypal2',
      merchantAccountId: 'paypal2',
      accountLabel: 'UK Store – GBP',
      result: 'matched',
      why: 'Matched UK Store – GBP: it takes GBP one-time payments. Your routing rules set this.',
      technicalWhy: 'Matched by merchant policy',
    },
  ];
  const harness = createClientHarness('authorized', { trace });
  await waitFor(() => harness.calls.hostedFields === 1);

  const rows = harness.elements['decision-trace'].children;
  assert.equal(rows.length, 2);
  // Each row is a marker followed by the copy block.
  const copy = rows[0].children[1];
  assert.equal(copy.children[0].textContent, 'EU Store – EUR');
  assert.equal(copy.children[1].textContent, 'Skipped EU Store – EUR: it takes EUR, not GBP');
  assert.equal(copy.children[2].dataset.audience, 'technical');
  assert.match(copy.children[2].textContent, /paypal · currency EUR ≠ GBP/);
});

test('the routing reason names the currency and payment type, not the merchant account again', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);

  const reason = harness.elements['route-reason'].textContent;
  assert.equal(reason, 'GBP one-time payments go to this account.');
  assert.doesNotMatch(reason, /Routed to|because/);

  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.elements['route-reason'].textContent.includes('recurring'));
  assert.equal(harness.elements['route-reason'].textContent, 'GBP recurring payments go to this account.');
});

test('an approved payment for a failure test is never shown as a confirmed plan (R1)', async () => {
  const { calls, elements } = createClientHarness('unexpected-approved');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['verification-card'].hidden);

  assert.equal(elements['verification-title'].textContent, 'Different from the plan');
  assert.doesNotMatch(elements['verification-title'].textContent, /Confirmed/);
  assert.match(elements['verification-copy'].textContent, /Do not retry/);
  assert.equal(elements['verification-card'].classList.values.has('is-failed'), true);
  assert.match(
    elements['expected-returned-summary'].textContent,
    /^Mismatch: Braintree returned a different result than planned\. Do not retry\./
  );
  assert.equal(elements['expected-returned-summary'].attributes.get('role'), 'alert');
  assert.equal(elements['next-step-link'].textContent, 'Open this payment in Activity');
  assert.equal(elements['next-step-link'].href, '/demo/log#event-event-unexpected-1');
});

test('the bank check line reads its final text once the server has answered (R2)', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => calls.payment === 1 && !elements['expected-returned'].hidden);

  assert.equal(elements['three-d-secure-status'].textContent, 'Bank check passed.');
  assert.doesNotMatch(elements['three-d-secure-status'].textContent, /checking/i);
});

test('an authorised one-time payment does not use subscription wording (R8)', async () => {
  const { calls, elements } = createClientHarness('authorized');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.doesNotMatch(elements['checkout-status'].textContent, /matched the plan/i);
  assert.match(elements['checkout-status'].textContent, /Braintree confirmed the account and currency/);
});

test('a declined payment shows no liability move and labels the optional bank check as not counted (R10)', async () => {
  const { calls, elements } = createClientHarness('expected-decline');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['expected-returned'].hidden);

  assert.equal(elements['liability-shifted-proof'].textContent, 'Not applicable');
  assert.equal(elements['liability-shift-possible-proof'].textContent, 'Not applicable');
  const [, bankRow] = elements['expected-returned-rows'].children;
  assert.equal(bankRow.children[0].textContent, 'Bank check (3D Secure)');
  assert.equal(bankRow.children[3].children[0].children[1], 'Not counted');
  assert.doesNotMatch(bankRow.children[3].children[0].children[1], /Not required/);
});

test('a declined payment offers the approved purchase, with its Activity row as the secondary link (decline destination)', async () => {
  const { calls, elements } = createClientHarness('expected-decline');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.equal(elements['next-step-link'].textContent, 'Run the approved purchase');
  assert.equal(elements['next-step-link'].href, '/demo/payments?preset=gbp-one-time');
  assert.equal(elements['next-step-secondary-link'].hidden, false);
  assert.equal(elements['next-step-secondary-link'].textContent, 'Open this payment in Activity');
  assert.equal(elements['next-step-secondary-link'].href, '/demo/log#event-event-decline-1');
});

test('a Braintree rejection offers the approved purchase, with its Activity row as the secondary link (rejection destination)', async () => {
  const { calls, elements } = createClientHarness('expected-rejection');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.equal(elements['next-step-link'].textContent, 'Run the approved purchase');
  assert.equal(elements['next-step-secondary-link'].href, '/demo/log#event-event-rejection-1');
});

test('a stopped bank check retries on the page, with its Activity row as the secondary link (bank check destination)', async () => {
  const { calls, elements } = createClientHarness('bank-check-stopped');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.equal(elements['next-step-link'].textContent, 'Try the bank check again');
  assert.equal(elements['next-step-link'].href, '#three-d-secure-scenarios');
  assert.equal(elements['next-step-secondary-link'].textContent, 'Open this payment in Activity');
  assert.equal(elements['next-step-secondary-link'].href, '/demo/log#event-event-blocked-1');
});

test('a chargeback dispute sale points to Disputes, not to the generic Activity link (dispute destination)', async () => {
  const presets = [
    {
      scenarioId: 'gbp-dispute',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '10.00',
      transactionMode: 'submit_for_settlement',
      expectedOutcome: 'approved',
      paymentMethod: 'card',
      disputeScenario: 'true',
    },
  ];
  const { calls, elements, presets: [dispute] } = createClientHarness('matched-proof', { presets });
  await waitFor(() => calls.hostedFields === 1);

  await dispute.dispatch('click');
  await waitFor(() => !elements['run-payment'].disabled);
  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['next-step'].hidden);

  assert.equal(elements['next-step-link'].textContent, 'Open disputes');
  assert.equal(elements['next-step-link'].href, '/demo/disputes');
  assert.equal(elements['next-step-secondary-link'].hidden, true, 'the generic Activity link is replaced');
});

test('a PayPal payment closed before approval offers the approved purchase', async () => {
  const presets = [
    { scenarioId: 'gbp-paypal', currency: 'GBP', paymentType: 'one_time', amount: '10.00', transactionMode: 'submit_for_settlement', expectedOutcome: 'approved', paymentMethod: 'paypal' },
  ];
  const harness = createClientHarness('route-mismatch', { presets, paymentMethods: ['card', 'paypal'] });
  await waitFor(() => harness.calls.hostedFields === 1);
  await harness.presets[0].dispatch('click');
  await waitFor(() => harness.calls.paypalButtonConfig);

  harness.calls.paypalButtonConfig.onCancel();

  assert.equal(harness.elements['next-step'].hidden, false);
  assert.equal(harness.elements['next-step-link'].textContent, 'Run the approved purchase');
  assert.equal(harness.elements['next-step-link'].href, '/demo/payments?preset=gbp-one-time');
  assert.match(harness.elements['checkout-status'].textContent, /No payment was sent/);
});

test('a fraud test says when no fraud decision came back, and is labelled as a fraud test (R9, R19)', async () => {
  const presets = [
    {
      scenarioId: 'gbp-fraud-review',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '10.00',
      transactionMode: 'submit_for_settlement',
      expectedOutcome: 'approved',
      paymentMethod: 'card',
      fraudCardNumber: '4111140000000002',
    },
  ];
  const { calls, elements, presets: [fraud] } = createClientHarness('matched-proof', { presets });
  await waitFor(() => calls.hostedFields === 1);

  await fraud.dispatch('click');
  await waitFor(() => elements['run-payment'].disabled === false);
  assert.equal(elements['run-payment-label'].textContent, 'Run the fraud test');
  assert.doesNotMatch(elements['run-payment-label'].textContent, /rejection/i);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['verification-card'].hidden);

  assert.equal(elements['verification-title'].textContent, 'Approved. No fraud review decision was returned.');
  assert.match(elements['verification-copy'].textContent, /Fraud Protection Advanced may be off in this Sandbox/);
  assert.doesNotMatch(elements['verification-title'].textContent, /Confirmed/);
});

test('a requested low-value exemption is shown as requested, and the bank decides (R11)', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  elements['three-d-secure-exemption'].checked = true;
  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['expected-returned'].hidden);

  assert.equal(calls.threeDSecureVerifications.at(-1).requestedExemptionType, 'low_value');
  assert.equal(elements['exemption-proof-row'].hidden, false);
  assert.equal(elements['exemption-proof'].textContent, 'Exemption requested. The bank decides.');
});

test('no exemption line appears when none was requested (R11)', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['expected-returned'].hidden);

  assert.equal(elements['exemption-proof-row'].hidden, true);
});

test('a one-off charge from a saved method says no bank check ran on it, and shows the check made when saving separately (D2)', async () => {
  const harness = createClientHarness('route-mismatch');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePaymentType(harness.elements, 'recurring');
  await waitFor(() => harness.calls.hostedFields === 2 && !harness.elements['run-payment'].disabled);
  await harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => harness.elements['run-vault-one-time'].hidden === false);

  await harness.elements['run-vault-one-time'].dispatch('click');
  await waitFor(() => harness.calls.vaultOneTime === 1 && !harness.elements['three-d-secure-proof'].hidden);

  assert.equal(harness.elements['three-d-secure-status-proof'].textContent, 'Not run on this charge');
  assert.notEqual(harness.elements['three-d-secure-status-proof'].textContent, 'Authenticated');
  assert.equal(harness.elements['vault-check-proof-row'].hidden, false, 'the saved-card check is labelled separately');
  assert.equal(harness.elements['vault-check-proof'].textContent, 'Authenticated', 'the card check made when it was saved');
});

test('an unsupported currency never says the bank check is ready (R18)', async () => {
  const { calls, elements } = createClientHarness('route-mismatch', { unmatchedRoute: true });
  await waitFor(() => calls.preview >= 1 && !elements['no-route-notice'].hidden);

  assert.equal(elements['three-d-secure-status'].textContent, 'No bank check, because no account takes this payment.');
  assert.doesNotMatch(elements['three-d-secure-status'].textContent, /Ready/);
  assert.equal(elements['run-payment'].disabled, true, 'nothing can be sent');
});

test('a bank check that did not move liability is never shown as passed (item 1)', async () => {
  const { calls, elements } = createClientHarness('matched-proof', {
    bankCheckWithoutLiability: true,
    threeDSecureResult: {
      nonce: 'three-d-secure-upgraded-reference',
      liabilityShiftPossible: false,
      liabilityShifted: false,
    },
  });
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => calls.payment === 1 && !elements['expected-returned'].hidden);

  assert.equal(
    elements['three-d-secure-status'].textContent,
    'Bank check failed without a challenge. Liability for fraud chargebacks did not move to the bank.'
  );
  assert.equal(elements['three-d-secure-status'].dataset.state, 'failed');
  assert.doesNotMatch(elements['three-d-secure-status'].textContent, /passed/i);
  // Business view: the Braintree status word becomes plain copy (item E22).
  assert.equal(elements['three-d-secure-status-proof'].textContent, 'Bank check failed without a challenge');
  assert.equal(elements['liability-shifted-proof'].textContent, 'No');
  // The raw Braintree status sits beside the plain copy, for Technical view only.
  assert.equal(elements['three-d-secure-raw-status-code'].textContent, 'authenticate_frictionless_failed');
  assert.equal(elements['three-d-secure-raw-status'].hidden, false);
  assert.doesNotMatch(elements['three-d-secure-status'].textContent, /authenticate_/);
  // The proof table carries the same raw status in its Technical-only row, and never in the plain cell.
  assert.equal(elements['three-d-secure-raw-proof'].textContent, 'authenticate_frictionless_failed');
  assert.equal(elements['three-d-secure-raw-proof-row'].hidden, false);
  assert.doesNotMatch(elements['three-d-secure-status-proof'].textContent, /authenticate_/);
});

test('a bank check that moved liability still reads as passed (item 1)', async () => {
  const { calls, elements } = createClientHarness('matched-proof');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => calls.payment === 1 && !elements['expected-returned'].hidden);

  assert.equal(elements['three-d-secure-status'].textContent, 'Bank check passed.');
  assert.equal(elements['three-d-secure-status'].dataset.state, 'authenticated');
});

test('an approved payment on a failure test uses plain copy, not the server wording (item 3)', async () => {
  const { calls, elements } = createClientHarness('unexpected-approved');
  await waitFor(() => calls.hostedFields === 1 && !elements['run-payment'].disabled);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['verification-card'].hidden);

  assert.equal(
    elements['checkout-status'].textContent,
    'Braintree approved this payment, but the plan was Declined by the bank. Do not retry this transaction.'
  );
  assert.doesNotMatch(elements['checkout-status'].textContent, /sandbox failure|this test expected/);
});

test('fraud tests say no bank check ran, so the line agrees with the proof table (item 2)', async () => {
  const presets = [
    {
      scenarioId: 'gbp-fraud-review',
      currency: 'GBP',
      paymentType: 'one_time',
      amount: '10.00',
      transactionMode: 'submit_for_settlement',
      expectedOutcome: 'approved',
      paymentMethod: 'card',
      fraudCardNumber: '4111140000000002',
    },
  ];
  const { calls, elements, presets: [fraud] } = createClientHarness('matched-proof', { presets });
  await waitFor(() => calls.hostedFields === 1);

  await fraud.dispatch('click');
  await waitFor(() => elements['run-payment'].disabled === false);
  assert.equal(elements['three-d-secure-status'].textContent, 'No bank check on this test.');
  assert.doesNotMatch(elements['three-d-secure-status'].textContent, /runs when you pay/);

  await elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !elements['expected-returned'].hidden);
  assert.equal(elements['three-d-secure-status-proof'].textContent, 'Bank check not run');
});

test('an amount change replaces the Pay Later message with one for the new amount, and shows it', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalMessageRenders.length === 1 && harness.elements['paypal-messages'].hidden === false);

  harness.elements.amount.value = '25.50';
  await harness.elements.amount.dispatch('input');
  await waitFor(() => harness.calls.paypalMessageConfigs.at(-1)?.amount === '25.50' && harness.elements['paypal-messages'].hidden === false);

  const container = harness.elements['paypal-messages'];
  assert.equal(container.children.length, 1, 'only the newest message slot is kept');
  assert.equal(container.children[0].id, harness.calls.paypalMessageRenders.at(-1).slice(1));
  assert.equal(container.hidden, false);
});

test('the outcome change rebuilds the Pay Later message for the amount it sets in code', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.elements['paypal-messages'].hidden === false);
  const rendersBefore = harness.calls.paypalMessageRenders.length;

  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.calls.paypalMessageRenders.length > rendersBefore);
  await waitFor(() => harness.calls.paypalMessageConfigs.at(-1)?.amount === harness.elements.amount.value);

  assert.equal(harness.elements.amount.value, '2001.00');
  assert.equal(harness.elements['paypal-messages'].hidden, false);
  assert.equal(harness.elements['paypal-messages'].children.length, 1);
});

test('the PayPal decline keeps a PayPal label on the run button', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);

  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.elements['run-payment-label'].textContent === 'Run the PayPal decline test');
  assert.equal(harness.elements['run-payment-label'].textContent, 'Run the PayPal decline test');
});

test('the card decline keeps the bank label on the run button', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  harness.elements['expected-outcome'].value = 'processor_declined';
  await harness.elements['expected-outcome'].dispatch('change');
  await waitFor(() => harness.elements['run-payment-label'].textContent === 'Run the bank decline test');
});

test('the Pay Later config never carries a label, and every label is one the SDK accepts', async () => {
  const harness = createClientHarness('authorized');
  await waitFor(() => harness.calls.hostedFields === 1);
  await choosePayPal(harness);
  await waitFor(() => harness.calls.paypalPayLaterRenders === 1);

  const payLater = harness.calls.paypalButtonConfigs.filter((config) => config.fundingSource === 'paylater');
  assert.ok(payLater.length >= 1);
  for (const config of payLater) assert.equal(Object.hasOwn(config.style, 'label'), false);
});

test('the raw bank check status row is marked Technical only, and the Business copy stays plain', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../views/demo.hbs'), 'utf8');
  assert.match(html, /<div id="three-d-secure-raw-proof-row" data-audience="technical" hidden>/);
  assert.match(html, /<dd id="three-d-secure-status-proof">Not performed<\/dd>/);
});

// A minimal one-time payment reply, for the proof headline and narration tests.
// The card and PayPal flows both read these fields.
function oneTimeReply(body, {
  status = 200,
  success = true,
  paymentApproved = false,
  expected = 'processor_declined',
  actual = 'processor_declined',
  actualPaymentMethod = null,
  paymentMethodPassed = true,
  error,
  narration,
} = {}) {
  const paymentMethod = body?.paymentMethod || 'card';
  const payload = {
    success,
    paymentApproved,
    request: { ...body, paymentMethod, expectedOutcome: expected },
    route: {
      matched: true,
      intent: { currency: 'GBP', paymentType: 'one_time' },
      account: {
        key: 'gbp',
        label: 'UK Store – GBP',
        merchantAccountId: 'paypal2',
        paymentMethods: ['card', 'paypal'],
        threeDSecurePolicy: 'optional',
      },
      reason: 'GBP one-time payments use paypal2.',
      trace: [],
    },
    braintreeResult: { success: paymentApproved, transaction: { id: 'one-time-transaction-1' } },
    transactionStatus: actual,
    demoOutcome: { expected, actual, matched: expected === actual },
    verification: { passed: true, explanation: 'The returned merchant account matches.' },
    currencyVerification: { passed: true, explanation: 'The returned currency matches.' },
    paymentMethodVerification: {
      passed: paymentMethodPassed,
      actualPaymentMethod: actualPaymentMethod || paymentMethod,
      explanation: paymentMethodPassed ? 'The returned payment method matches.' : 'The returned payment method differs.',
    },
    threeDSecureVerification: {
      policy: 'optional',
      applicable: false,
      required: false,
      performed: false,
      status: null,
      liabilityShiftPossible: null,
      liabilityShifted: null,
      passed: true,
      explanation: 'Not applicable to this test.',
    },
    auditEventId: 'event-one-time-1',
    audit: { persisted: true },
    ...(narration ? { narration } : {}),
    ...(error ? { error } : {}),
  };
  return response(status, payload);
}

// Runs a card payment against a scripted reply and waits for the proof.
async function runCardAgainst(reply) {
  const harness = createClientHarness('authorized', { paymentResponse: reply });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);
  await harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !harness.elements['verification-card'].hidden);
  return harness;
}

test('the proof headline follows the comparison: matched decline, matched rejection, planned decline that Braintree approved, and a PayPal mismatch (R1)', async () => {
  const matchedDecline = await runCardAgainst((body) => oneTimeReply(body, {
    expected: 'processor_declined',
    actual: 'processor_declined',
  }));
  assert.equal(matchedDecline.elements['verification-title'].textContent, 'Matched the plan: Braintree declined this as planned.');

  const matchedRejection = await runCardAgainst((body) => oneTimeReply(body, {
    expected: 'gateway_rejected',
    actual: 'gateway_rejected',
  }));
  assert.equal(matchedRejection.elements['verification-title'].textContent, 'Matched the plan: Braintree rejected this as planned.');

  const approvedAgainstPlan = await runCardAgainst((body) => oneTimeReply(body, {
    status: 422,
    success: false,
    paymentApproved: true,
    expected: 'processor_declined',
    actual: 'approved',
    error: {
      code: 'UNEXPECTED_DEMO_OUTCOME',
      message: 'Braintree approved this payment, but the plan was Declined by the bank. Do not retry this transaction.',
    },
  }));
  assert.equal(approvedAgainstPlan.elements['verification-title'].textContent, 'Different from the plan');
  assert.equal(approvedAgainstPlan.elements['verification-card'].classList.values.has('status--passed'), false);

  const paypalMismatch = await createClientHarness('authorized', {
    paymentResponse: (body) => oneTimeReply(body, {
      status: 422,
      success: false,
      expected: 'approved',
      actual: 'approved',
      paymentApproved: true,
      actualPaymentMethod: 'card',
      paymentMethodPassed: false,
      error: {
        code: 'PAYMENT_METHOD_VERIFICATION_FAILED',
        message: "Braintree returned a card payment, but this test planned a PayPal payment. Do not retry.",
      },
    }),
  });
  await waitFor(() => paypalMismatch.calls.hostedFields === 1);
  await choosePayPal(paypalMismatch);
  await paypalMismatch.calls.paypalButtonConfig.createOrder();
  await paypalMismatch.calls.paypalButtonConfig.onApprove({ orderID: 'sandbox-order-id' });
  await waitFor(() => paypalMismatch.elements['verification-card'].hidden === false);

  const mismatchTitle = paypalMismatch.elements['verification-title'].textContent;
  assert.equal(mismatchTitle, "Mismatch: Braintree's answer differs from the plan");
  assert.doesNotMatch(mismatchTitle, /Confirmed/);
});

test('a matched decline is neutral: no green tick, no Confirmed, and it says Braintree declined it as planned', async () => {
  const matchedDecline = await runCardAgainst((body) => oneTimeReply(body, {
    expected: 'processor_declined',
    actual: 'processor_declined',
  }));
  const card = matchedDecline.elements['verification-card'];
  const title = matchedDecline.elements['verification-title'].textContent;
  assert.equal(title, 'Matched the plan: Braintree declined this as planned.');
  assert.doesNotMatch(title, /Confirmed|Approved/);
  assert.equal(matchedDecline.elements['verification-icon'].textContent, '•');
  assert.equal(card.classList.values.has('status--passed'), false);
  assert.equal(card.classList.values.has('status--failed'), false);
  assert.equal(card.classList.values.has('is-failed'), false);
  assert.equal(card.classList.values.has('is-neutral'), true);
  assert.doesNotMatch(matchedDecline.elements['verification-copy'].textContent, /\bapproved\b/i);
});

test('a matched approval keeps the green Confirmed headline and tick', async () => {
  const approved = await runCardAgainst((body) => oneTimeReply(body, {
    paymentApproved: true,
    expected: 'approved',
    actual: 'approved',
  }));
  const card = approved.elements['verification-card'];
  assert.equal(approved.elements['verification-title'].textContent, 'Confirmed: Braintree processed this as planned');
  assert.equal(approved.elements['verification-icon'].textContent, '✓');
  assert.equal(card.classList.values.has('status--passed'), true);
  assert.equal(card.classList.values.has('is-neutral'), false);
});

test('a fraud preset that Braintree declines as planned is not called Approved when no fraud decision came back', async () => {
  const fraudPreset = {
    scenarioId: 'gbp-fraud-rejected',
    currency: 'GBP',
    paymentType: 'one_time',
    amount: '10.00',
    transactionMode: 'submit_for_settlement',
    expectedOutcome: 'gateway_rejected',
    paymentMethod: 'card',
    fraudCardNumber: '4000111111111511',
  };
  const harness = createClientHarness('authorized', {
    presets: [fraudPreset],
    paymentResponse: (body) => oneTimeReply({ ...body, scenarioId: 'gbp-fraud-rejected' }, {
      expected: 'gateway_rejected',
      actual: 'gateway_rejected',
    }),
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);
  await harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !harness.elements['verification-card'].hidden);

  const title = harness.elements['verification-title'].textContent;
  assert.equal(title, 'Matched the plan: Braintree rejected this as planned.');
  assert.doesNotMatch(title, /Approved/);
  assert.equal(harness.elements['verification-card'].classList.values.has('status--passed'), false);
});

test('How this payment ran is hidden until a run, then shows the server steps in order, with the API name only as Technical', async () => {
  const narration = {
    steps: [
      { key: 'fields', kind: 'done', business: 'Payment details loaded', technical: 'hostedFields.tokenize' },
      { key: 'token', kind: 'done', business: 'Card details turned into a one-time token', technical: 'nonce' },
      { key: 'answer', kind: 'error', business: 'Declined by the bank', technical: 'processor_declined' },
    ],
  };
  const harness = createClientHarness('authorized', {
    paymentResponse: (body) => oneTimeReply(body, { narration }),
  });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);

  assert.equal(harness.elements['payment-narration'].hidden, true, 'hidden before a run');
  assert.equal(harness.elements['narration-steps'].children.length, 0);

  await harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => harness.elements['payment-narration'].hidden === false);

  const items = harness.elements['narration-steps'].children;
  assert.deepEqual(items.map((item) => item.className), [
    'narration-step is-done',
    'narration-step is-done',
    'narration-step is-error',
  ]);
  assert.deepEqual(items.map((item) => item.children[0].textContent), ['1', '2', '3']);
  const copy = items.map((item) => item.children[1]);
  assert.equal(copy[0].children[0].textContent, 'Payment details loaded');
  assert.equal(copy[0].children[1].textContent, 'hostedFields.tokenize');
  assert.equal(copy[0].children[1].attributes.get('data-audience'), 'technical', 'the API name is Technical only');
  assert.equal(copy[2].children[1].textContent, 'processor_declined');
});

test('a run with no narration keeps How this payment ran hidden, and an unknown step kind falls back to info', async () => {
  const withoutNarration = await runCardAgainst((body) => oneTimeReply(body));
  assert.equal(withoutNarration.elements['payment-narration'].hidden, true);
  assert.equal(withoutNarration.elements['narration-steps'].children.length, 0);

  const odd = await runCardAgainst((body) => oneTimeReply(body, {
    narration: {
      steps: [
        { key: 'x', kind: 'mystery', business: 'Something happened' },
        { key: 'y', kind: 'success', business: '' },
        { key: 'z', kind: 'success', business: 'Order confirmed' },
      ],
    },
  }));
  assert.equal(odd.elements['payment-narration'].hidden, false);
  const items = odd.elements['narration-steps'].children;
  assert.deepEqual(items.map((item) => item.className), ['narration-step is-info', 'narration-step is-success']);
  assert.equal(items[1].children[1].children[0].textContent, 'Order confirmed');
});

test('the Business and Technical choice is remembered for the browser session only (sessionStorage)', () => {
  const loadCommon = (target) => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'scripts', 'console', 'common.js'), 'utf8');
    const context = vm.createContext(target);
    vm.runInContext(source, context, { filename: 'common.js' });
    return context;
  };
  const memoryStorage = (initial = {}) => {
    const data = { ...initial };
    return {
      getItem: (key) => (Object.hasOwn(data, key) ? data[key] : null),
      setItem: (key, value) => { data[key] = String(value); },
      data,
    };
  };

  const session = memoryStorage();
  const local = memoryStorage();
  const context = loadCommon({ sessionStorage: session, localStorage: local });
  context.MerchantDemo.setAudience(null, 'technical', context);

  assert.equal(session.data[context.MerchantDemo.AUDIENCE_KEY], 'technical');
  assert.equal(Object.hasOwn(local.data, context.MerchantDemo.AUDIENCE_KEY), false, 'not kept across sessions');

  const newSession = loadCommon({ sessionStorage: memoryStorage(), localStorage: memoryStorage({ [context.MerchantDemo.AUDIENCE_KEY]: 'technical' }) });
  assert.equal(newSession.MerchantDemo.getAudience(newSession), 'business', 'a new session starts on Business');
});
