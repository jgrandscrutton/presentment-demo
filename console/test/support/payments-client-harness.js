'use strict';

// Shared harness for the payments-client-*.test.js files: a fake DOM, the vm sandbox that runs the
// payment runner scripts in public/scripts/payments/, and the helpers the tests use to drive them.

const assert = require('node:assert/strict');
const { jsonResponse, PAYMENTS_PAGE_SCRIPTS, runPublicScripts } = require('./browser-scripts');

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
    'paypal-actions',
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
    'inspector-panel',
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
    'transaction-source-code',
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
      // The server's wording: "<Account> takes <CUR> <type> payments. <basis>"
      reason: options.routeReason !== undefined
        ? options.routeReason
        : `${recurring ? `${currency} recurring account` : `${currency} one-time account`} takes ${currency} ${recurring ? 'recurring' : 'one-time'} payments. Your routing rules set this.`,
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
    hostedFieldsFocus: [],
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
    return jsonResponse(503, {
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
      return jsonResponse(200, {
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
        return jsonResponse(422, {
          success: false,
          error: { code: 'CLIENT_TOKEN_REJECTED', message: 'Braintree did not issue a client token.' },
        });
      }
      return jsonResponse(200, {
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
        return jsonResponse(503, {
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
      return jsonResponse(200, { success: true, status: 'ok' });
    }
    if (url === '/api/demo/recurring/start') {
      calls.recurringStart += 1;
      if (options.recurringStartFailure) {
        return jsonResponse(422, options.recurringStartFailure);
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
        return jsonResponse(200, {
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
      return jsonResponse(200, {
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
      return jsonResponse(200, {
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
        return jsonResponse(422, {
          success: false,
          error: {
            code: 'PAYPAL_VAULT_ONE_TIME_UNSUPPORTED',
            message: 'This demo does not run a non-recurring PayPal vault charge without device-data collection.',
          },
          retrySafe: true,
        });
      }
      return jsonResponse(200, {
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
      return jsonResponse(200, {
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
      return jsonResponse(200, {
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
      return jsonResponse(502, {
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
      return jsonResponse(502, {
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
      return jsonResponse(200, {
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
      return jsonResponse(200, {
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
      return jsonResponse(200, {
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
      return jsonResponse(200, {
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
      return jsonResponse(422, {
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
      return jsonResponse(422, {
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
      return jsonResponse(200, {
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

    return jsonResponse(502, {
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
            // Hosted Fields focus a field by key; the harness records the key.
            focus(field, callback) {
              calls.hostedFieldsFocus.push(field);
              if (typeof callback === 'function') callback();
            },
            async tokenize(tokenizeOptions) {
              calls.tokenizeOptions.push(structuredClone(tokenizeOptions ?? null));
              if (options.hostedFieldsTokenizeError) {
                throw Object.assign(
                  new Error(options.hostedFieldsTokenizeError.message),
                  {
                    code: options.hostedFieldsTokenizeError.code,
                    details: options.hostedFieldsTokenizeError.details,
                  }
                );
              }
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

  // The scripts load into one context in the order console/head and payments.hbs
  // load them in the browser (PAYMENTS_PAGE_SCRIPTS); payments/start.js comes last.
  runPublicScripts({
    document,
    window,
    fetch,
    console,
    navigator: options.navigator,
  }, PAYMENTS_PAGE_SCRIPTS);

  return {
    calls,
    elements,
    document,
    refreshButton,
    refreshStatus,
    staleCatalogContent,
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

// Reads the PayPal panel's funding sources in the order they were built.
function fundingSourcesOf(harness) {
  return harness.calls.paypalButtonConfigs.map((config) => config.fundingSource);
}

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
  return jsonResponse(status, payload);
}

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

async function submitCardPayment(harness) {
  await harness.elements['demo-payment-form'].dispatch('submit');
  return harness.calls.requests.findLast(
    (request) => request.url === '/api/demo/payments/one-time'
  );
}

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
  return jsonResponse(status, payload);
}

// Runs a card payment against a scripted reply and waits for the proof.
async function runCardAgainst(reply) {
  const harness = createClientHarness('authorized', { paymentResponse: reply });
  await waitFor(() => harness.calls.hostedFields === 1 && !harness.elements['run-payment'].disabled);
  await harness.elements['demo-payment-form'].dispatch('submit');
  await waitFor(() => !harness.elements['verification-card'].hidden);
  return harness;
}

module.exports = { FakeClassList, FakeElement, PAYPAL_STYLE_LABELS, createClientHarness, choosePaymentType, waitFor, choosePayPal, fundingSourcesOf, paypalPaymentResponse, savePayPalForVault, vaultOneTimeRequestFor, submitCardPayment, oneTimeReply, runCardAgainst };
