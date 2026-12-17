/*
 * The "Expected and returned" table on the payment runner: each planned value
 * beside the value Braintree returned, with a match, mismatch or pending state.
 * state.js reads render and reset from window.MerchantDemo.expectedReturned. A
 * classic script loaded before the other runner scripts by console/views/payments.hbs.
 */
(() => {
  'use strict';

  const demo = window.MerchantDemo;
  const MerchantLabels = window.MerchantLabels;
  const expectedReturned = document.querySelector('#expected-returned');
  const expectedReturnedSummary = document.querySelector('#expected-returned-summary');
  const expectedReturnedRows = document.querySelector('#expected-returned-rows');
  const proofPlaceholder = document.querySelector('#proof-placeholder');

  // The account labels the server rendered on the form, keyed by merchant account ID.
  function accountLabels() {
    try {
      const form = document.querySelector('#demo-payment-form');
      const parsed = JSON.parse(form.dataset.accountLabels || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  // Business-readable name for each returned value.
  function returnedAccountLabel(merchantAccountId) {
    if (!merchantAccountId) return null;
    const labels = accountLabels();
    return Object.hasOwn(labels, merchantAccountId) ? labels[merchantAccountId] : null;
  }

  // The bank check shown for the charge on screen. A charge taken from a saved
  // card has no bank check of its own; its check happened when the card was saved.
  function ownBankCheckLabel(verification) {
    if (verification?.evidenceScope === 'vault_setup') return 'Checked when saved';
    if (verification?.transactionAuthenticated === false) return 'Not run on this charge';
    return MerchantLabels.threeDSecureStatusLabel(verification?.status) ||
      (verification?.performed ? 'Bank check run' : 'Bank check not run');
  }

  function resetExpectedReturned() {
    if (expectedReturned) expectedReturned.hidden = true;
    if (expectedReturnedRows) expectedReturnedRows.replaceChildren();
    if (expectedReturnedSummary) {
      expectedReturnedSummary.textContent = '';
      expectedReturnedSummary.removeAttribute('role');
    }
  }

  // The merchant account the payment was planned for and the one Braintree returned.
  function merchantAccountRow(verification, route) {
    const actualId = verification.actualMerchantAccountId || null;
    const returnedLabel = actualId
      ? returnedAccountLabel(actualId) || 'An account not in your list'
      : null;
    return {
      check: 'Merchant account',
      expected: route.account?.label || 'Planned account',
      returned: returnedLabel || 'Not returned yet',
      state: verification.passed === true
        ? 'match'
        : actualId
          ? 'mismatch'
          : 'pending',
    };
  }

  function currencyRow(currencyCheck, route) {
    return {
      check: 'Currency',
      expected: currencyCheck.expectedCurrency || route.intent?.currency || '—',
      returned: currencyCheck.actualCurrency || 'Not returned yet',
      state: currencyCheck.passed === true
        ? 'match'
        : currencyCheck.actualCurrency ? 'mismatch' : 'pending',
    };
  }

  function paymentMethodRow(methodCheck, request) {
    const paymentMethodLabels = MerchantLabels.PAYMENT_METHOD_LABELS;
    const expectedMethod = paymentMethodLabels[request.paymentMethod] || request.paymentMethod || '—';
    const returnedMethod = methodCheck.actualPaymentMethod
      ? paymentMethodLabels[methodCheck.actualPaymentMethod] || methodCheck.actualPaymentMethod
      : null;
    return {
      check: 'Payment method',
      expected: expectedMethod,
      returned: returnedMethod || 'Not returned yet',
      state: methodCheck.passed === true
        ? 'match'
        : returnedMethod ? 'mismatch' : 'pending',
    };
  }

  // A required bank check must pass and move liability; an optional one is not counted.
  function bankCheckRows(payload, threeDSecure) {
    if (threeDSecure.required !== true) {
      return [{
        check: 'Bank check (3D Secure)',
        expected: 'Optional',
        returned: ownBankCheckLabel(threeDSecure),
        state: 'neutral',
      }];
    }

    const notPaid = payload.paymentApproved === false;
    const liability = MerchantLabels.liabilityState({
      paymentApproved: payload.paymentApproved,
      liabilityShifted: threeDSecure.liabilityShifted,
    });
    return [
      {
        check: 'Bank check (3D Secure)',
        expected: 'Required: must pass',
        returned: ownBankCheckLabel(threeDSecure),
        state: threeDSecure.passed === true ? 'match' : 'mismatch',
      },
      {
        check: 'Fraud chargeback liability moves to the bank',
        expected: 'Yes',
        returned: MerchantLabels.LIABILITY_SHORT_LABELS[liability],
        state: liability === 'moved'
          ? 'match'
          : notPaid ? 'neutral' : 'mismatch',
      },
    ];
  }

  // One row per check the server reported, in table order.
  function buildExpectedReturnedRows(payload) {
    const route = payload.route || {};
    const request = payload.request || {};
    const threeDSecure = payload.threeDSecureVerification || null;
    const rows = [];

    if (payload.verification) rows.push(merchantAccountRow(payload.verification, route));
    if (payload.currencyVerification) rows.push(currencyRow(payload.currencyVerification, route));
    if (payload.paymentMethodVerification) {
      rows.push(paymentMethodRow(payload.paymentMethodVerification, request));
    }
    if (threeDSecure && threeDSecure.applicable !== false) {
      rows.push(...bankCheckRows(payload, threeDSecure));
    }
    return rows;
  }

  // One table row: the check, the planned value, the returned value and a badge.
  function buildExpectedReturnedRow(row) {
    const tr = document.createElement('tr');
    tr.dataset.state = row.state;

    const check = document.createElement('th');
    check.setAttribute('scope', 'row');
    check.textContent = row.check;

    const expected = document.createElement('td');
    const expectedLabel = document.createElement('strong');
    expectedLabel.textContent = row.expected;
    expected.append(expectedLabel);

    const returned = document.createElement('td');
    const returnedLabel = document.createElement('strong');
    returnedLabel.textContent = row.returned;
    returned.append(returnedLabel);

    const result = document.createElement('td');
    const badge = document.createElement('span');
    const statusByState = {
      match: { cls: 'status--passed', icon: '✓', text: 'Match' },
      mismatch: { cls: 'status--failed', icon: '✕', text: 'Mismatch' },
      pending: { cls: '', icon: '…', text: 'Pending' },
      neutral: { cls: '', icon: '–', text: 'Not counted' },
    }[row.state] || { cls: '', icon: '…', text: 'Pending' };
    badge.className = `status expected-result is-${row.state} ${statusByState.cls}`.trim();
    const icon = document.createElement('span');
    icon.className = 'status-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = statusByState.icon;
    badge.append(icon, statusByState.text);
    result.append(badge);

    tr.append(check, expected, returned, result);
    return tr;
  }

  function renderExpectedReturned(payload) {
    if (!expectedReturned || !expectedReturnedRows) return;
    const rows = payload?.route ? buildExpectedReturnedRows(payload) : [];
    if (rows.length === 0) {
      resetExpectedReturned();
      return;
    }

    const mismatches = rows.filter((row) => row.state === 'mismatch');
    const pending = rows.filter((row) => row.state === 'pending');
    expectedReturnedRows.replaceChildren(...rows.map(buildExpectedReturnedRow));

    // A different result counts as a mismatch even when every value matched.
    const resultMismatch = payload.demoOutcome?.matched === false;
    const differences = [
      ...mismatches.map((row) => row.check.toLowerCase()),
      ...(resultMismatch ? ['result'] : []),
    ];
    if (differences.length > 0) {
      expectedReturnedSummary.textContent = `Mismatch: Braintree returned a different ${differences.join(', ')} than planned. Do not retry. Open this payment in Activity to review it.`;
      expectedReturnedSummary.setAttribute('role', 'alert');
      expectedReturnedSummary.dataset.state = 'mismatch';
    } else if (pending.length > 0) {
      expectedReturnedSummary.textContent = 'Everything returned so far matches the plan. Some values are checked later.';
      expectedReturnedSummary.removeAttribute('role');
      expectedReturnedSummary.dataset.state = 'pending';
    } else {
      expectedReturnedSummary.textContent = 'All checks match the plan.';
      expectedReturnedSummary.removeAttribute('role');
      expectedReturnedSummary.dataset.state = 'match';
    }
    expectedReturned.hidden = false;
    expectedReturned.dataset.state = differences.length > 0 ? 'mismatch' : 'match';
    if (proofPlaceholder) proofPlaceholder.hidden = true;
  }

  demo.expectedReturned = Object.freeze({ render: renderExpectedReturned, reset: resetExpectedReturned });
})();
