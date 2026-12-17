'use strict';

// The bank check (3D Secure) and account check on Activity rows: wording, tones and
// their styles.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createViewEngine } = require('../view-engine');

const { VIEW_ALL, buildActivityViewModel } = require('../presentation/activity');
const {
  catalogService,
  storeWith,
  transaction,
  routeDecision,
  businessText,
  rowsById,
} = require('./support/activity-fixtures');

const template = createViewEngine();
const ROOT = path.join(__dirname, '..');

test('a payment with no recorded 3D Secure shows a dash with the words for screen readers only', async () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([transaction({ id: 'no-3ds', threeDSecurePolicy: null })]),
  });
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);

  assert.match(
    html,
    /<span class="log-three-d-secure is-neutral"><span aria-hidden="true">–<\/span><span class="visually-hidden">Not recorded<\/span><\/span>/
  );
  assert.doesNotMatch(html, /<dt>3D Secure<\/dt><dd>Not recorded<\/dd>/);
});

test('Business view shows the bank check and hides the account check, the filter and the route note', async () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([routeDecision(), transaction({ id: 'listed-payment' })]),
  });
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  const business = businessText(html);

  assert.match(html, /<span>Bank check<\/span>/);
  assert.match(business, /Bank check/);
  assert.doesNotMatch(business, /Account check|Account matched/);
  assert.doesNotMatch(business, /route decision/);
  assert.doesNotMatch(business, /Show\s+Payments, disputes/);
  assert.doesNotMatch(html, /Account check/);
  assert.doesNotMatch(html, /<span>Show<\/span>/);
});

test('the account check is green only for a matched account on a payment that did not fail', () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({ id: 'matched-ok', verified: true, outcome: 'succeeded' }),
      transaction({ id: 'matched-failed', verified: true, transactionStatus: 'processor_declined', response: { success: false, transaction: { id: 'txn-failed', status: 'processor_declined', merchantAccountId: 'account-gbp', currencyIsoCode: 'GBP' } } }),
      transaction({ id: 'not-matched', verified: false, outcome: 'succeeded' }),
    ]),
  });
  const rows = rowsById(model);
  assert.equal(rows.get('matched-ok').verificationLabel, 'Account matched');
  assert.equal(rows.get('matched-ok').verificationTone, 'passed');
  assert.notEqual(rows.get('matched-failed').verificationTone, 'passed');
  assert.equal(rows.get('not-matched').verificationTone, 'failed');
});

test('a passed bank check on a declined payment is never marked as liability moved', () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({
        id: 'declined-shifted',
        verified: true,
        threeDSecurePolicy: 'required',
        threeDSecureStatus: 'authenticate_successful',
        liabilityShifted: true,
        response: { success: false },
        threeDSecureVerification: {
          policy: 'required',
          performed: true,
          status: 'authenticate_successful',
          liabilityShifted: true,
          passed: true,
        },
      }),
    ]),
    query: { view: VIEW_ALL },
  });
  const row = rowsById(model).get('declined-shifted');
  assert.match(row.threeDSecureLabel, /Fraud chargeback liability did not move, because the payment was not approved$/);
  assert.doesNotMatch(row.threeDSecureLabel, /moved to the bank/);
  assert.notEqual(row.threeDSecureClass, 'is-verified');
});

test('a failed bank check without a challenge reads in plain words, and the raw status never appears', async () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({
        id: 'sale-2925',
        verified: false,
        threeDSecurePolicy: 'required',
        threeDSecureStatus: 'authenticate_frictionless_failed',
        liabilityShifted: false,
        threeDSecureVerification: {
          policy: 'required',
          performed: true,
          status: 'authenticate_frictionless_failed',
          liabilityShifted: false,
          passed: false,
        },
      }),
    ]),
    query: { view: VIEW_ALL },
  });
  const row = rowsById(model).get('sale-2925');
  assert.equal(
    row.threeDSecureLabel,
    'Required · Bank check failed without a challenge · Fraud chargeback liability stayed with Merchant & Co.'
  );
  assert.equal(row.threeDSecureShortLabel, 'Bank check failed without a challenge');
  assert.equal(row.threeDSecureClass, 'is-failed');

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  const visible = businessText(html);
  assert.match(html, /<span class="log-three-d-secure is-failed">Bank check failed without a challenge<\/span>/);
  assert.match(visible, /Bank check failed without a challenge/);
  assert.doesNotMatch(visible, /Authenticate frictionless failed|authenticate_frictionless_failed/i);
  assert.doesNotMatch(html, /authenticate_frictionless_failed/);
});

test('an unrecognised Braintree 3D Secure status reads as a recorded bank check, never as a raw code', async () => {
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([
      transaction({
        id: 'unknown-3ds-status',
        threeDSecureStatus: 'authenticate_some_new_outcome',
        threeDSecureVerification: { policy: 'optional', performed: true, status: 'authenticate_some_new_outcome', passed: true },
      }),
    ]),
    query: { view: VIEW_ALL },
  });
  const row = rowsById(model).get('unknown-3ds-status');
  assert.equal(row.threeDSecureShortLabel, 'Bank check result recorded');

  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.doesNotMatch(businessText(html), /authenticate_some_new_outcome|Authenticate some new outcome/);
});

test('activity and the runner read one list of 3D Secure status wording', () => {
  const { readableThreeDSecureStatus } = require('../presentation/activity-rows');
  const shared = require('../public/scripts/console/labels');
  const source = fs.readFileSync(path.join(ROOT, 'public', 'scripts', 'payments', 'card.js'), 'utf8');
  assert.doesNotMatch(source, /authenticate_frictionless_failed/, 'the runner keeps no 3D Secure map of its own');
  assert.doesNotMatch(source, /function readableThreeDSecureStatus/, 'the runner has no local status reader');
  assert.match(source, /MerchantLabels\.threeDSecureStatusLabel/, 'the runner reads the shared labels');
  const fallback = 'Bank check result recorded';
  assert.equal(readableThreeDSecureStatus('authenticate_not_in_the_list'), fallback);
  assert.equal(readableThreeDSecureStatus(null), null);
  for (const [status, label] of Object.entries(shared.THREE_D_SECURE_STATUS_LABELS)) {
    assert.equal(readableThreeDSecureStatus(status), label, status);
  }
});

// The bank check colour follows the bank check's own status, the same tone
// rule the console uses elsewhere. The account check never colours it.
test('a bank check that passed reads green even when the account check failed', async () => {
  const passedSale = transaction({
    id: 'bank-check-passed',
    verified: false,
    threeDSecurePolicy: 'required',
    threeDSecureStatus: 'authenticate_successful',
    liabilityShifted: true,
    threeDSecureVerification: {
      policy: 'required',
      performed: true,
      status: 'authenticate_successful',
      liabilityShifted: true,
    },
  });
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([passedSale]),
    query: { view: VIEW_ALL },
  });
  const row = rowsById(model).get('bank-check-passed');
  assert.equal(row.threeDSecureToneClass, 'is-passed');
  assert.equal(row.threeDSecureShortLabel, 'Authenticated');
  assert.equal(row.verificationTone, 'failed', 'the account check still reports its own result');
  // The rendered bank check cell uses the tone class, so the green shows on the page.
  const html = await template.render(path.join(ROOT, 'views', 'activity.hbs'), model);
  assert.match(html, /<span class="log-three-d-secure is-passed">Authenticated<\/span>/, 'the bank check cell is green on the page');

});

test('a failed bank check reads red, and an unrecognised or missing one reads neutral', async () => {
  const failed = transaction({
    id: 'bank-check-failed',
    threeDSecurePolicy: 'required',
    threeDSecureStatus: 'authenticate_rejected',
    liabilityShifted: false,
    threeDSecureVerification: {
      policy: 'required',
      performed: true,
      status: 'authenticate_rejected',
      liabilityShifted: false,
      passed: false,
    },
  });
  const unknown = transaction({
    id: 'bank-check-unknown',
    threeDSecurePolicy: 'optional',
    threeDSecureStatus: 'lookup_enrolled',
    liabilityShifted: null,
    threeDSecureVerification: {
      policy: 'optional',
      performed: true,
      status: 'lookup_enrolled',
      liabilityShifted: null,
    },
  });
  const model = buildActivityViewModel({
    service: catalogService(),
    store: storeWith([failed, unknown]),
    query: { view: VIEW_ALL },
  });
  const rows = rowsById(model);
  assert.equal(rows.get('bank-check-failed').threeDSecureToneClass, 'is-failed');
  assert.equal(rows.get('bank-check-unknown').threeDSecureToneClass, 'is-neutral');

});

test('the Activity stylesheet colours each bank check tone and drops the old unstyled class', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'console', 'activity.css'), 'utf8');
  const rule = (selector) => {
    const start = css.indexOf(`${selector} {`);
    assert.notEqual(start, -1, `${selector} is styled`);
    return css.slice(start, css.indexOf('}', start));
  };
  assert.match(rule('.log-three-d-secure.is-passed'), /color: var\(--color-success-text\)/);
  assert.match(rule('.log-three-d-secure.is-failed'), /color: var\(--color-danger-text\)/);
  assert.match(rule('.log-three-d-secure.is-neutral'), /color: var\(--color-text-muted\)/);
  assert.doesNotMatch(css, /is-verified/);
});
