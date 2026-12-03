(async function () {
  const container = document.querySelector('[data-storefront-payment]');
  const messageElements = [...document.querySelectorAll('[data-paylater-message], [data-paylater-site-message]')];
  if (!container && !messageElements.length) return;
  const feedback = container?.querySelector('[data-payment-feedback]') || document.createElement('p');
  const cardFeedback = container?.querySelector('[data-card-feedback]');
  const cardButton = container?.querySelector('[data-card-submit]');
  const demoForm = container?.querySelector('[data-demo-billing]');
  const recurring = ['plan', 'demo'].includes(container?.dataset.kind);
  const consent = container?.querySelector('[data-billing-consent]');
  // One-time pages (device, basket) take the returning PayPal customer; Vault pages (plans, /basic) never do.
  const oneTime = !recurring && ['device', 'cart'].includes(container?.dataset.kind);
  // The shopper's stage on this page: product, basket or checkout. A page without a stage counts as product.
  const pageStage = container ? (container.dataset.stage || 'product') : undefined;
  // Express payments skip only the stages the shopper has not reached. From the product page that is Basket and Checkout;
  // from the basket the Basket stage was visited, so only Checkout is skipped. Plans have no basket, so they skip both too.
  const EXPRESS_SKIPS = { product: ['basket', 'checkout'], basket: ['checkout'], checkout: [] };
  const expressSkips = [...(EXPRESS_SKIPS[pageStage] || [])];
  const loadSkipped = recurring ? [...expressSkips] : [];
  // Presenter-only "What's happening" panel. Every call is a no-op without it, and a panel fault never breaks a payment.
  const narrate = step => { try { window.MerchantNarration?.step(redactStep(step)); } catch { /* the drawer is optional */ } };
  const setStage = (key, skipped = []) => { try { window.MerchantNarration?.setStage?.(key, { skipped }); } catch { /* the drawer is optional */ } };
  // The stage tracker's journey. The payment method decides whether 3D Secure runs: only cards go through it.
  const journey = { method: 'card', skipped: [] };
  function startJourney(method) {
    journey.method = method;
    journey.skipped = [...expressSkips];
    journeyStage('payment-details');
  }
  function journeyStage(key) {
    const skipped = [...journey.skipped];
    if (journey.method !== 'card') skipped.push('authentication');
    setStage(key, skipped);
  }
  // Redaction for everything the panel shows. Nonces, client tokens, device data, emails, card numbers and CVVs never leave in full.
  function maskNonce(text) { const prefix = /^([a-z]+)_/i.exec(text)?.[1] || 'nonce'; return `${prefix}_…${text.slice(-4)}`; }
  function maskEmail(text) { const at = text.indexOf('@'); return at > 0 ? `${text[0]}***${text.slice(at)}` : '[email]'; }
  function maskCard(digits) { return `${digits.slice(0, 6)}••••••${digits.slice(-4)}`; }
  function redactValue(value, key = '') {
    if (Array.isArray(value)) return value.map(item => redactValue(item, key));
    if (value && typeof value === 'object') {
      const out = {};
      for (const [name, item] of Object.entries(value)) if (!/cvv|cvc|securitycode/i.test(name)) out[name] = redactValue(item, name);
      return out;
    }
    if (typeof value !== 'string' || value.startsWith('[')) return value;
    if (/^(nonce|paymentMethodNonce)$/i.test(key)) return maskNonce(value);
    if (/^clientToken$/i.test(key)) return `[client token, ${value.length} characters]`;
    if (/deviceData/i.test(key)) return '[device data collected]';
    if (/payerId/i.test(key)) return '[payer id collected]';
    if (/paymentId/i.test(key)) return '[payment id collected]';
    if (/email/i.test(key)) return maskEmail(value);
    if (/^(number|cardNumber)$/i.test(key)) return maskCard(value.replace(/\D/g, ''));
    return value.replace(/\b\d{13,19}\b/g, digits => maskCard(digits));
  }
  function redactFor(value) {
    let out = redactValue(value);
    // The panel's own redact is applied on top when it exists. Its output is used only if it is an object.
    try { const remote = window.MerchantNarration?.redact; if (typeof remote === 'function') { const again = remote(out); if (again && typeof again === 'object') out = again; } } catch { /* keep the local redaction */ }
    return out;
  }
  function redactStep(step) {
    const next = { ...step };
    if (step.request !== undefined) next.request = redactFor(step.request);
    if (step.response !== undefined) next.response = redactFor(step.response);
    return next;
  }
  const walletActions = [];
  let activeQuote, client, tokenData, quoteWork = Promise.resolve(), quoteVersion = 0;
  let busy = false, cardReady = false, quoteReady = false, threeDSecurePromise;
  let scenarioId = null, hostedFields = null, hostedFieldsWork = Promise.resolve();
  let localPaymentInstance = null, localPaymentNoted = false;
  // Place order waits for a complete, valid card form. The scenario pills wait until the picker is wired and the first card fields are ready.
  let cardFieldsValid = false, pickerReady = false;

  async function request(url, body) {
    const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) { const error = new Error(result.error || 'This payment option is unavailable. Please try again.'); error.trace = result.trace; throw error; }
    return result;
  }
  function updateControls() {
    const blocked = busy || !quoteReady || (recurring && !consent?.checked);
    if (cardButton) cardButton.disabled = blocked || !cardReady || !cardFieldsValid;
    syncScenarioPills();
    container?.querySelectorAll('[data-wallet-action], [data-local-method]').forEach(button => {
      button.disabled = blocked;
      button.setAttribute('aria-disabled', String(blocked));
      button.style.pointerEvents = blocked ? 'none' : '';
    });
    for (const actions of walletActions) blocked ? actions.disable() : actions.enable();
  }
  function freeze(value) {
    busy = value;
    // Progress text is neutral (is-busy). Clearing it here lets any error that follows read in the error colour.
    feedback.classList.remove('is-busy');
    cardFeedback?.classList.remove('is-busy');
    document.querySelectorAll('.storage-pill, .colour-pill, .contract-pill, .topup-pill, .threshold-pill, #add-to-basket, [data-demo-billing] input, [data-demo-billing] select, [data-monthly-limit]').forEach(input => { input.disabled = value; });
    if (!value && demoForm) toggleDemoFields();
    if (consent) consent.disabled = value;
    updateControls();
  }
  function canStart() {
    if (busy || !quoteReady) { feedback.textContent = 'Wait for the payment details to finish updating.'; return false; }
    if (recurring && !consent?.checked) { feedback.textContent = 'Confirm the billing terms before continuing.'; consent?.focus(); return false; }
    if (demoForm && !demoForm.reportValidity()) return false;
    const email = container?.querySelector('[data-billing-email]');
    return !email || email.reportValidity();
  }
  function selection() {
    return {
      ...(demoForm ? Object.fromEntries(new FormData(demoForm)) : {}),
      kind: container.dataset.kind,
      deviceId: container.dataset.deviceId,
      storageIndex: Number(document.querySelector('.storage-pill.active')?.dataset.storageIndex || 0),
      colour: document.querySelector('.colour-pill.active')?.dataset.colour,
      planId: container.dataset.planId,
      contractLengthId: document.querySelector('.contract-pill.active')?.dataset.contractId,
      topUpAmount: document.querySelector('.topup-pill.active')?.dataset.amount,
      threshold: document.querySelector('.threshold-pill.active')?.dataset.threshold,
      monthlyLimit: document.querySelector('[data-monthly-limit]')?.value,
    };
  }
  function toggleDemoFields() {
    const type = demoForm.elements.type.value;
    demoForm.querySelectorAll('[data-for-types]').forEach(section => {
      section.hidden = !section.dataset.forTypes.split(' ').includes(type);
      section.querySelectorAll('input,select').forEach(input => { input.disabled = section.hidden; });
    });
  }
  function refreshQuote() {
    const version = ++quoteVersion;
    quoteReady = false;
    if (consent) consent.checked = false;
    updateControls();
    quoteWork = quoteWork.catch(() => {}).then(async () => {
      if (version !== quoteVersion) return;
      try {
        const prepared = await request('/api/storefront/quote', selection());
        if (version !== quoteVersion) return;
        activeQuote = prepared;
        quoteReady = true;
        const terms = container.querySelector('[data-billing-terms]');
        if (terms) terms.textContent = prepared.consentText;
        feedback.textContent = '';
        renderLocalPayments().catch(() => {});
      } catch (error) { if (version === quoteVersion) feedback.textContent = error.message; }
      updateControls();
    });
    return quoteWork;
  }
  // Braintree's answer as the server reports it. Unknown statuses use the plain fallback line.
  function braintreeAnswer(status) {
    if (!status) return { title: 'Payment approved', business: 'Braintree approved the payment.', technical: 'transaction.sale: approved', kind: 'success' };
    if (status === 'active') return { title: 'Plan accepted', business: 'Braintree accepted the plan.', technical: 'subscription: active', kind: 'success' };
    if (status === 'setup_pending') return { title: 'Plan accepted', business: 'Braintree accepted the plan. Recurring billing is being set up.', technical: 'subscription: setup_pending', kind: 'success' };
    return { title: 'Braintree answered', business: 'The payment record has the details.', technical: `billingStatus: ${status}`, kind: 'done' };
  }
  async function complete(nonce, options = {}) {
    feedback.classList.add('is-busy');
    feedback.textContent = 'Processing securely…';
    journeyStage('authorisation');
    narrate({ title: 'Payment sent to Braintree', business: 'Our server is asking Braintree to take the payment.', technical: recurring ? 'paymentMethod.create, subscription.create' : 'transaction.sale', kind: 'info', stage: 'authorisation' });
    const payRequest = { quoteId: activeQuote.id, nonce, savePaymentMethod: options.savePaymentMethod === true, ...(options.localPayment ? { localPayment: options.localPayment } : {}) };
    let result;
    try {
      result = await request('/api/storefront/pay', {
        ...payRequest, savedMethodId: options.savedMethodId,
        billingConsent: consent?.checked === true,
        email: container.querySelector('[data-billing-email]')?.value || undefined,
      });
    } catch (error) {
      narrate({ title: 'Payment not completed', business: 'The payment did not go through. The payment record has the details.', technical: 'transaction.sale: not approved', kind: 'error', stage: 'authorisation', endpoint: 'POST /api/storefront/pay', request: payRequest, response: { success: false, error: error.message, trace: error.trace } });
      throw error;
    }
    narrate({ ...braintreeAnswer(result.billingStatus), stage: 'authorisation', endpoint: 'POST /api/storefront/pay', request: payRequest, response: { success: true, billingStatus: result.billingStatus } });
    journeyStage('confirmation');
    narrate({ title: 'Order confirmed', business: 'Your order is confirmed.', technical: 'checkout confirmation page', kind: 'success', stage: 'confirmation', endpoint: 'GET /checkout/confirmation', response: { trace: result.trace } });
    if (options.redirect !== false) window.location.assign(result.redirect);
    return result;
  }
  function getThreeDSecure() {
    threeDSecurePromise ||= braintree.threeDSecure.create({ client, version: 2 });
    return threeDSecurePromise;
  }
  // The 3D Secure step carries the scenario's expected result next to what Braintree returned. Mismatches are said plainly.
  function threeDSecureStep(scenario, request, response, shifted, error) {
    const expectedOutcome = scenario?.outcome;
    const expected = scenario?.result;
    // The comparison in the panel uses the plain words Pass or Fail; the sentence stays in the business text.
    const expectedWord = expectedOutcome === undefined ? undefined : (expectedOutcome === 'pass' ? 'Pass' : 'Fail');
    if (error) {
      return { title: 'Bank check did not complete', business: 'The payment was not sent. Try again or use another payment method.', technical: 'threeDSecure.verifyCard: error', kind: 'error', stage: 'authentication', endpoint: 'threeDSecure.verifyCard()', request, response: { error: error.message }, expected: expectedWord };
    }
    const differs = expectedOutcome !== undefined && (expectedOutcome === 'pass') !== shifted;
    const lead = shifted ? 'The shopper\'s bank confirmed their identity, so fraud liability moved to the bank.' : 'The payment was not sent. Try another card or payment method.';
    const returned = `Braintree returned: ${shifted ? 'liability shifted to the bank' : 'liability did not shift to the bank'}.`;
    // A scenario gets one plain sentence. The panel's comparison box shows the expected and returned results, and says when they differ.
    // Your own card has no expected result, so the plain lead and what Braintree returned are shown.
    const sentence = shifted
      ? 'Bank check passes. Braintree authorises the payment.'
      : 'Bank check fails, so the store stops before taking payment. Nothing is charged.';
    const lines = expected ? [sentence] : [lead, returned];
    return {
      title: shifted ? 'Bank check passed' : 'Bank check did not pass', business: lines.filter(Boolean).join(' '),
      technical: `threeDSecure.verifyCard: liabilityShifted ${shifted}`, kind: shifted ? 'success' : 'error', stage: 'authentication',
      endpoint: 'threeDSecure.verifyCard()', request, response, expected: expectedWord, actual: shifted ? 'Pass' : 'Fail',
    };
  }
  async function authenticate(payload) {
    journey.method = 'card';
    journeyStage('authentication');
    const threeDSecure = await getThreeDSecure();
    const scenario = activeScenario();
    const bin = payload.details?.bin || payload.bin;
    const email = container.querySelector('[data-billing-email]')?.value || activeQuote.email;
    const verifyRequest = { amount: activeQuote.amount, bin, email, billingAddress: { countryCodeAlpha2: activeQuote.billingAddress?.countryCodeAlpha2 } };
    let verified;
    try {
      verified = await threeDSecure.verifyCard({
        amount: activeQuote.amount, nonce: payload.nonce, bin, email,
        billingAddress: activeQuote.billingAddress, onLookupComplete: (_data, next) => next(),
      });
    } catch (error) {
      narrate(threeDSecureStep(scenario, verifyRequest, undefined, false, error));
      // Braintree's wording stays in the panel's Technical view. The shopper gets the store's own line.
      throw new Error('Card authentication was not completed. Please try again.');
    }
    const info = verified.threeDSecureInfo || {};
    const shifted = Boolean(verified.liabilityShifted ?? info.liabilityShifted);
    narrate(threeDSecureStep(scenario, verifyRequest, {
      liabilityShifted: shifted,
      liabilityShiftPossible: Boolean(verified.liabilityShiftPossible ?? info.liabilityShiftPossible),
      threeDSecureInfo: { status: info.status, enrolled: info.enrolled },
    }, shifted));
    if (!shifted) throw new Error('Card authentication was not completed. Please try again.');
    return verified.nonce;
  }
  // A message is rebuilt when its amount changes, not updated in place: the old one is closed and cleared first, so no stale amount stays on screen.
  const messageInstances = new Map(), messageAmounts = new Map(), messageVersions = new Map();
  const MESSAGE_WAIT_MS = 8000;
  // Resolves true once PayPal has inserted something into the element, false if nothing arrives in time.
  // PayPal can resolve render() before its frame is in the DOM, so a single childElementCount check is not enough.
  function whenMessageShows(element) {
    if (element.childElementCount) return Promise.resolve(true);
    return new Promise(resolve => {
      const finish = shown => { observer.disconnect(); clearTimeout(timer); resolve(shown); };
      const observer = new MutationObserver(() => { if (element.childElementCount) finish(true); });
      const timer = setTimeout(() => finish(element.childElementCount > 0), MESSAGE_WAIT_MS);
      observer.observe(element, { childList: true, subtree: true });
    });
  }
  async function renderMessage(element) {
    const version = (messageVersions.get(element) || 0) + 1;
    messageVersions.set(element, version);
    const previous = messageInstances.get(element);
    messageInstances.delete(element);
    // Never wait on the old instance: a close that hangs or throws must not stop the new amount from rendering.
    try { Promise.resolve(previous?.close?.()).catch(() => {}); } catch { /* the message may already be gone */ }
    // Each render gets a fresh slot. PayPal's SDK can keep state on a container it rendered into before, which showed the
    // old amount after a storage change, so a container is never reused. Clearing the element also drops any superseded
    // slot, so an old amount is never left on screen.
    const slot = document.createElement('div');
    slot.dataset.paylaterSlot = String(version);
    element.replaceChildren(slot);
    element.hidden = false;
    const amount = element.dataset.paylaterAmount;
    messageAmounts.set(element, amount);
    const placement = element.dataset.paylaterPlacement || (container?.dataset.kind === 'cart' ? 'cart' : amount ? 'product' : 'home');
    const current = () => version === messageVersions.get(element) && slot.isConnected;
    try {
      const message = paypal.Messages({ ...(amount ? { amount: Number(amount) } : {}), placement, style: element.dataset.paylaterLayout === 'flex' || element.dataset.ppStyleLayout === 'flex' ? { layout: 'flex', ratio: '20x1', color: 'blue' } : { layout: 'text', logo: { type: 'primary' }, text: { color: 'black' } } });
      await message.render(slot);
      if (!current()) { try { Promise.resolve(message.close?.()).catch(() => {}); } catch { /* superseded */ } slot.remove(); return; }
      messageInstances.set(element, message);
      const shown = await whenMessageShows(slot);
      if (!current()) { slot.remove(); return; }
      // Nothing rendered means nothing shown: no gap. The site-wide strip stays hidden until PayPal renders something into it.
      if (shown) element.closest('[data-paylater-strip]')?.removeAttribute('hidden');
      else { element.replaceChildren(); element.hidden = true; collapseStrip(element); }
    } catch { if (current()) { element.replaceChildren(); element.hidden = true; collapseStrip(element); } else slot.remove(); }
  }
  // The site-wide Pay Later strip is reserved from load. It collapses only when nothing renders into it or the SDK fails.
  const collapseStrip = element => { const strip = element?.closest?.('[data-paylater-strip]'); if (strip) strip.hidden = true; };
  const collapseStrips = () => { for (const strip of document.querySelectorAll('[data-paylater-strip]')) strip.hidden = true; };
  async function renderMessages() {
    if (typeof paypal.Messages !== 'function') { collapseStrips(); return; }
    // Watch for amount changes before the first renders finish. A first render can wait up to MESSAGE_WAIT_MS, and a
    // storage change in that window must still re-render the message.
    new MutationObserver(records => {
      const changed = new Set(records.map(record => record.target));
      for (const element of changed) {
        if (messageAmounts.has(element) && messageAmounts.get(element) !== element.dataset.paylaterAmount) renderMessage(element);
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-paylater-amount'] });
    await Promise.all(messageElements.map(renderMessage));
  }
  // The express label appears only once a wallet is on the page.
  function revealExpress() {
    const label = container?.querySelector('[data-express-label]');
    if (label) label.hidden = false;
  }
  async function setupWallet() {
    // Braintree's returning-customer option: one-time pages only, and only when the server found a saved PayPal account.
    const returning = oneTime && tokenData?.returningPayPal === true;
    const wallet = await braintree.paypalCheckout.create({ client, ...(returning ? { autoSetDataUserIdToken: true } : {}) });
    // buyer-country is a Sandbox-only test parameter. The server sets data-buyer-country on the body only for a Sandbox gateway.
    const buyerCountry = document.body.dataset.buyerCountry;
    const sdkOptions = recurring
      ? { vault: true, intent: 'tokenize', locale: 'en_GB', components: 'buttons,messages' }
      : { currency: 'GBP', intent: 'capture', components: 'buttons,messages', locale: 'en_GB', 'enable-funding': 'paylater' };
    // No amount in the SDK dataAttributes, by decision. The SDK script loads once per page, before the quote amount is known, and a storage or colour change would leave a stale amount. The order amount is sent with createPayment at click time, from activeQuote.paymentOptions.
    await wallet.loadPayPalSDK(buyerCountry ? { ...sdkOptions, 'buyer-country': buyerCountry } : sdkOptions);
    renderMessages().catch(() => {});
    const root = container?.querySelector('[data-paypal-buttons]');
    if (!root) return;
    const sources = recurring ? [paypal.FUNDING.PAYPAL] : [paypal.FUNDING.PAYPAL, paypal.FUNDING.PAYLATER];
    const shown = [];
    for (const source of sources) {
      const buttons = paypal.Buttons({
        fundingSource: source,
        onInit: (_data, actions) => { walletActions.push(actions); updateControls(); },
        onClick: (_data, actions) => canStart() ? actions.resolve() : actions.reject(),
        style: { layout: 'vertical', shape: 'pill', label: 'pay' },
        [recurring ? 'createBillingAgreement' : 'createOrder']: async () => {
          if (!canStart()) throw new Error('Review the checkout details.');
          freeze(true);
          startJourney('paypal');
          try {
            const orderOptions = await wallet.createPayment(activeQuote.paymentOptions);
            narrate({ title: 'PayPal payment started', business: 'The shopper is taken to PayPal to approve the payment.', technical: 'paypalCheckout.createPayment', kind: 'info', stage: 'payment-details', endpoint: 'paypalCheckout.createPayment()', request: activeQuote.paymentOptions });
            return orderOptions;
          }
          catch (error) { freeze(false); feedback.textContent = error.message; throw error; }
        },
        onApprove: async data => {
          try {
            const payload = await wallet.tokenizePayment(data);
            narrate(recurring
              ? { title: 'Approved for future charges', business: 'The shopper agreed to PayPal billing for future charges.', technical: 'paypalCheckout.tokenizePayment, vault: true', kind: 'done', stage: 'payment-details', endpoint: 'paypalCheckout.tokenizePayment()', response: { nonce: payload.nonce, details: { email: payload.details?.email, payerId: payload.details?.payerId } } }
              : { title: 'Approved in PayPal', business: 'The shopper approved the payment in PayPal.', technical: 'paypalCheckout.tokenizePayment', kind: 'done', stage: 'payment-details', endpoint: 'paypalCheckout.tokenizePayment()', response: { nonce: payload.nonce, details: { email: payload.details?.email, payerId: payload.details?.payerId } } });
            await complete(payload.nonce);
          }
          catch (error) { feedback.textContent = error.message; freeze(false); }
        },
        onCancel: () => { feedback.textContent = 'Payment cancelled. You can continue when ready.'; freeze(false); },
        onError: () => { feedback.textContent = 'PayPal could not complete checkout. Wait a moment, then try again.'; freeze(false); },
      });
      if (buttons.isEligible()) { const target = document.createElement('div'); root.appendChild(target); await buttons.render(target); shown.push(source); }
    }
    if (shown.includes(paypal.FUNDING.PAYPAL)) {
      narrate({ title: 'PayPal ready', business: 'PayPal is ready for checkout.', technical: 'paypalCheckout.loadPayPalSDK, Buttons.render', kind: 'done' });
      if (returning) narrate({ title: 'Returning PayPal customer', business: 'Returning customer. PayPal was asked to show the saved account.', technical: 'clientToken with customerId; autoSetDataUserIdToken: true', kind: 'done' });
      revealExpress();
    }
    if (shown.includes(paypal.FUNDING.PAYLATER)) narrate({ title: 'Pay Later available', business: 'PayPal Pay Later is available for this order.', technical: 'Buttons fundingSource: paylater, isEligible', kind: 'done' });
    updateControls();
  }
  // Test card scenarios. Each one prefills Hosted Fields with a Braintree 3D Secure test card, so the shopper sees the bank check that card triggers.
  // result is the expected outcome in plain words. The bank check is the card's 3D Secure response, which the store reads from verifyCard.
  const TEST_EXPIRY = '01/29';
  const TEST_CVV = '123';
  const SCENARIOS = [
    { id: 'frictionless-pass', label: 'Frictionless pass', number: '4000000000002701', outcome: 'pass', note: 'No bank page. ', result: 'Bank check passes. Braintree authorises the payment.' },
    { id: 'challenge-pass', label: 'Challenge pass', number: '4000000000002503', outcome: 'pass', note: 'The bank page asks for code 1234. ', result: 'Bank check passes. Braintree authorises the payment.' },
    { id: 'challenge-fail', label: 'Challenge fail', number: '4000000000002370', outcome: 'fail', note: 'The bank page asks for code 1234, then the check fails. ', result: 'Bank check fails, so the store stops before taking payment. Nothing is charged.' },
    { id: 'frictionless-fail', label: 'Frictionless fail', number: '4000000000002925', outcome: 'fail', note: 'No bank page. ', result: 'Bank check fails, so the store stops before taking payment. Nothing is charged.' },
    { id: 'own', label: 'Your own test card', outcome: undefined, note: 'Nothing is filled in. Enter any test card.', result: undefined },
  ];
  function activeScenario() { return SCENARIOS.find(item => item.id === scenarioId); }
  function prefillSummary(scenario) {
    return scenario?.number ? { number: scenario.number, expirationDate: TEST_EXPIRY, cvv: '[prefilled]' } : { prefill: 'none' };
  }
  function hostedFieldOptions(scenario) {
    const prefilled = Boolean(scenario?.number);
    return {
      client,
      styles: { input: { 'font-size': '16px', 'font-family': 'system-ui, sans-serif', color: '#2C2E2F' }, ':focus': { color: '#2E2DA8' }, '.invalid': { color: '#b42318' } },
      fields: {
        number: { container: '#card-number', placeholder: 'Card number', ...(prefilled ? { prefill: scenario.number } : {}) },
        expirationDate: { container: '#card-expiry', placeholder: 'MM / YY', ...(prefilled ? { prefill: TEST_EXPIRY } : {}) },
        cvv: { container: '#card-cvv', placeholder: 'CVV', ...(prefilled ? { prefill: TEST_CVV } : {}) },
      },
    };
  }
  const CARD_FIELDS = ['number', 'expirationDate', 'cvv'];
  // Hosted Fields' own validity for all three fields. No instance, or no state, counts as not valid.
  function cardFormValid(instance) {
    try { const fields = instance?.getState?.()?.fields || {}; return CARD_FIELDS.every(name => fields[name]?.isValid === true); }
    catch { return false; }
  }
  function refreshCardValidity(instance) {
    if (instance !== hostedFields) return;
    cardFieldsValid = cardFormValid(instance);
    updateControls();
  }
  // Scenario pills are disabled while the shopper is busy, and until the picker is wired and the first card fields are ready.
  function syncScenarioPills() {
    const pills = container?.querySelector('[data-scenario-picker]')?.querySelectorAll('[data-scenario]') || [];
    const off = busy || !pickerReady;
    for (const pill of pills) { pill.disabled = off; pill.setAttribute('aria-disabled', String(off)); }
  }
  // Hosted Fields cannot change a prefill in place, so the old fields are torn down and created again. Calls queue behind each other.
  function createCardFields(scenario) {
    const previous = hostedFields;
    hostedFields = null;
    cardReady = false;
    cardFieldsValid = false;
    updateControls();
    const created = hostedFieldsWork.catch(() => {}).then(async () => {
      try { await previous?.teardown(); } catch { /* the old fields may already be gone */ }
      const instance = await braintree.hostedFields.create(hostedFieldOptions(scenario));
      hostedFields = instance;
      cardReady = true;
      // Validity is read on creation (a prefill counts) and again on every change the shopper makes.
      instance.on?.('validityChange', () => refreshCardValidity(instance));
      refreshCardValidity(instance);
      narrate({ title: 'Card fields ready', business: 'Card details go straight to Braintree, not our server.', technical: 'hostedFields.create', kind: 'done', stage: 'checkout', endpoint: 'hostedFields.create()', request: prefillSummary(scenario), response: { ready: true } });
      updateControls();
    });
    hostedFieldsWork = created;
    return created;
  }
  function renderScenarioPicker() {
    const root = container?.querySelector('[data-scenario-picker]');
    if (!root) return;
    for (const button of root.querySelectorAll('[data-scenario]')) {
      const active = button.dataset.scenario === scenarioId;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    const scenario = activeScenario();
    const outcome = root.querySelector('[data-scenario-outcome]');
    if (outcome) outcome.textContent = scenario
      ? `${scenario.number ? `Test card ending ${scenario.number.slice(-4)}. ` : ''}${scenario.note}${scenario.result || ''}`
      : 'Choose a scenario to fill in a test card. Each one shows how the bank check ends.';
  }
  function chooseScenario(id) {
    if (busy || id === scenarioId || !SCENARIOS.some(item => item.id === id)) return;
    scenarioId = id;
    renderScenarioPicker();
    createCardFields(activeScenario()).catch(() => { if (cardFeedback) cardFeedback.textContent = 'Card payments are currently unavailable. Choose another payment option.'; });
  }
  function tokenizeSummary(payload) {
    const details = payload.details || {};
    return { type: payload.type, nonce: payload.nonce, details: { bin: details.bin, last4: details.lastFour, cardType: details.cardType, expirationMonth: details.expirationMonth, expirationYear: details.expirationYear } };
  }
  // Braintree's wording stays in the panel's Technical view. The shopper sees one plain line for each kind of card error.
  const CARD_ERRORS = { HOSTED_FIELDS_FIELDS_EMPTY: 'Enter your card details to continue.', HOSTED_FIELDS_FIELDS_INVALID: 'Check your card details and try again.' };
  async function tokenizeCard(fields) {
    try { return await fields.tokenize(); }
    catch (error) {
      const plain = CARD_ERRORS[error?.code] || 'We could not check your card details. Try again or choose another payment option.';
      narrate({ title: 'Card details not accepted', business: plain, technical: 'hostedFields.tokenize: not accepted', kind: 'error', stage: 'payment-details', endpoint: 'hostedFields.tokenize()', request: { fields: CARD_FIELDS, scenario: scenarioId || 'none' }, response: { error: error?.code || 'unknown' } });
      throw new Error(plain);
    }
  }
  async function setupCards() {
    const form = container?.querySelector('[data-card-form]');
    if (!form) return;
    form.addEventListener('submit', event => event.preventDefault());
    for (const button of container.querySelector('[data-scenario-picker]')?.querySelectorAll('[data-scenario]') || []) button.addEventListener('click', () => chooseScenario(button.dataset.scenario));
    renderScenarioPicker();
    await Promise.all([createCardFields(activeScenario()), getThreeDSecure()]);
    pickerReady = true;
    syncScenarioPills();
    form.addEventListener('submit', async () => {
      if (!canStart()) return;
      if (!hostedFields) { cardFeedback.textContent = 'Card fields are still loading. Try again in a moment.'; return; }
      const fields = hostedFields;
      // Enter with an empty or partial form never reaches tokenize.
      if (!cardFormValid(fields)) { cardFeedback.textContent = 'Enter your card details to continue.'; return; }
      freeze(true);
      startJourney('card');
      try {
        cardFeedback.classList.add('is-busy'); cardFeedback.textContent = 'Authenticating your card…';
        const payload = await tokenizeCard(fields);
        narrate({ title: 'Card details secured', business: 'Card details were turned into a one-time token. Our server never sees the card number.', technical: 'hostedFields.tokenize', kind: 'done', stage: 'payment-details', endpoint: 'hostedFields.tokenize()', request: { fields: ['number', 'expirationDate', 'cvv'], scenario: scenarioId || 'none' }, response: tokenizeSummary(payload) });
        const nonce = await authenticate(payload);
        await complete(nonce, { savePaymentMethod: container.querySelector('[data-save-card]')?.checked });
      }
      catch (error) { cardFeedback.textContent = error.message; feedback.textContent = ''; freeze(false); }
    });
  }
  async function setupSavedMethods() {
    const root = container?.querySelector('[data-saved-methods]');
    if (!root) return;
    const { methods: saved } = await request('/api/billing');
    // One-time pages send saved PayPal through the PayPal button, the returning-customer path, so this control lists cards only there.
    const methods = oneTime ? saved.filter(method => method.type !== 'PayPalAccount') : saved;
    if (!methods.length) return;
    const select = document.createElement('select'); select.className = 'form-input'; select.setAttribute('aria-label', 'Saved payment method');
    for (const method of methods) { const option = document.createElement('option'); option.value = method.id; option.textContent = method.label; select.appendChild(option); }
    const button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn-outline'; button.dataset.walletAction = ''; button.textContent = 'Use saved payment method';
    button.onclick = async () => {
      if (!canStart()) return;
      freeze(true);
      try {
        const saved = await request(`/api/billing/payment-methods/${encodeURIComponent(select.value)}/nonce`, {});
        if (saved.savedMethodId) { startJourney('vault'); await complete(undefined, { savedMethodId: saved.savedMethodId }); }
        else { startJourney('card'); await complete(await authenticate(saved)); }
      } catch (error) { feedback.textContent = error.message; freeze(false); }
    };
    root.append(select, button); updateControls();
  }
  async function setupApplePay() {
    const root = container?.querySelector('[data-express-wallets]');
    if (!root || !window.ApplePaySession || location.protocol !== 'https:' || !ApplePaySession.canMakePayments()) return false;
    const apple = await braintree.applePay.create({ client });
    const button = document.createElement('button'); button.type = 'button'; button.className = 'apple-pay-button'; button.dataset.walletAction = ''; button.setAttribute('aria-label', 'Buy with Apple Pay'); button.textContent = 'Apple Pay';
    button.onclick = () => {
      if (!canStart()) return;
      freeze(true);
      startJourney('wallet');
      let session;
      try { session = new ApplePaySession(3, apple.createPaymentRequest({ countryCode: 'GB', currencyCode: 'GBP', total: { label: 'Merchant & Co.', amount: activeQuote.amount } })); }
      catch { feedback.textContent = 'Apple Pay could not start. Choose another payment option.'; freeze(false); return; }
      session.onvalidatemerchant = async event => {
        try { session.completeMerchantValidation(await apple.performValidation({ validationURL: event.validationURL, displayName: 'Merchant & Co.' })); }
        catch { feedback.textContent = 'Apple Pay could not validate this store. Use another payment method.'; session.abort(); freeze(false); }
      };
      session.onpaymentauthorized = async event => {
        try {
          const payload = await apple.tokenize({ token: event.payment.token });
          narrate({ title: 'Apple Pay approved', business: 'The shopper approved the payment in Apple Pay.', technical: 'applePay.tokenize', kind: 'done', stage: 'payment-details', endpoint: 'applePay.tokenize()', response: { nonce: payload.nonce, type: payload.type, details: payload.details } });
          const result = await complete(payload.nonce, { redirect: false }); session.completePayment(ApplePaySession.STATUS_SUCCESS); window.location.assign(result.redirect);
        }
        catch (error) { session.completePayment(ApplePaySession.STATUS_FAILURE); feedback.textContent = error.message; freeze(false); }
      };
      session.oncancel = () => freeze(false);
      try { session.begin(); } catch { feedback.textContent = 'Apple Pay could not start. Please use another payment method.'; freeze(false); }
    };
    root.appendChild(button); updateControls(); revealExpress();
    narrate({ title: 'Apple Pay ready', business: 'Apple Pay is available on this device.', technical: 'applePay.create', kind: 'done' });
    return true;
  }
  async function setupGooglePay() {
    const root = container?.querySelector('[data-express-wallets]');
    if (!root || !window.isSecureContext) return false;
    let googlePayment;
    try { googlePayment = await braintree.googlePayment.create({ client, googlePayVersion: 2, ...(tokenData.googleMerchantId ? { googleMerchantId: tokenData.googleMerchantId } : {}) }); }
    catch (error) {
      // Technical view only: the shopper sees the wallet line from the page's availability note instead.
      narrate({ title: 'Google Pay unavailable', business: '', technicalOnly: true, technical: `googlePayment.create: ${error?.code || 'error'}`, kind: 'info', endpoint: 'googlePayment.create()', response: { code: error?.code || 'unknown', message: error?.message } });
      throw error;
    }
    if (!window.google?.payments?.api) await new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = 'https://pay.google.com/gp/p/js/pay.js'; script.onload = resolve; script.onerror = reject; document.head.appendChild(script); });
    const payments = new google.payments.api.PaymentsClient({ environment: tokenData.environment });
    const paymentRequest = () => {
      const data = googlePayment.createPaymentDataRequest({ transactionInfo: { currencyCode: 'GBP', totalPriceStatus: 'FINAL', totalPrice: activeQuote?.amount || '0.01' }, emailRequired: true });
      data.allowedPaymentMethods = data.allowedPaymentMethods.filter(method => method.type === 'CARD');
      return data;
    };
    const initial = paymentRequest();
    const ready = await payments.isReadyToPay({ apiVersion: 2, apiVersionMinor: 0, allowedPaymentMethods: initial.allowedPaymentMethods });
    if (!ready.result) return false;
    const button = payments.createButton({ buttonColor: 'black', buttonType: 'pay', buttonSizeMode: 'fill', onClick: () => {
      if (!canStart()) return;
      freeze(true);
      startJourney('wallet');
      payments.loadPaymentData(paymentRequest()).then(data => googlePayment.parseResponse(data)).then(async payload => {
        narrate({ title: 'Google Pay approved', business: 'The shopper approved the payment in Google Pay.', technical: 'googlePayment.parseResponse', kind: 'done', stage: 'payment-details', endpoint: 'googlePayment.parseResponse()', response: { nonce: payload.nonce, type: payload.type, details: payload.details } });
        // A card that is not network-tokenized still needs the 3D Secure check, so the stage tracker shows it.
        const nonce = payload.details?.isNetworkTokenized === true ? payload.nonce : await authenticate(payload);
        await complete(nonce);
      }).catch(error => { feedback.textContent = error.statusCode === 'CANCELED' ? 'Google Pay cancelled.' : error.message || 'Google Pay could not complete checkout.'; freeze(false); });
    } });
    button.dataset.walletAction = ''; root.appendChild(button); updateControls(); revealExpress();
    narrate({ title: 'Google Pay ready', business: 'Google Pay is available in this browser.', technical: 'googlePayment.create, isReadyToPay', kind: 'done' });
    return true;
  }
  // Pay by bank (iDEAL and Bancontact). The section shows only when the quote has a EUR amount AND Braintree's local payment client loads.
  const EURO_FORMAT = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' });
  async function renderLocalPayments() {
    const root = container?.querySelector('[data-local-payments]');
    if (!root || !client || !activeQuote) return;
    const local = activeQuote.localPayment;
    const version = quoteVersion;
    root.hidden = true;
    if (!local) return;
    let instance;
    try {
      if (!window.braintree?.localPayment) throw new Error('Local payment methods are not loaded.');
      localPaymentInstance ||= braintree.localPayment.create({ client, ...(local.merchantAccountId ? { merchantAccountId: local.merchantAccountId } : {}) });
      instance = await localPaymentInstance;
    } catch {
      localPaymentInstance = null;
      if (!localPaymentNoted) {
        localPaymentNoted = true;
        narrate({ title: 'Pay by bank unavailable', business: 'Bank payments are not offered on this checkout.', technical: 'Local payment methods are not enabled in this Sandbox', kind: 'info', stage: 'checkout', endpoint: 'localPayment.create()' });
      }
      return;
    }
    if (version !== quoteVersion || !instance) return;
    const euros = EURO_FORMAT.format(Number(local.amount));
    const copy = root.querySelector('[data-local-copy]');
    if (copy) copy.textContent = `Charged in euros: ${euros} at a demo exchange rate of ${local.rate} euros to the pound. No real money moves.`;
    if (!root.dataset.wired) {
      root.dataset.wired = 'true';
      for (const button of root.querySelectorAll('[data-local-method]')) button.addEventListener('click', () => payWithBank(button));
    }
    root.hidden = false;
    updateControls();
  }
  // Friendly words for a bank window that closed, was blocked, or failed. Braintree's own codes stay in the panel.
  function bankMessage(error) {
    const code = String(error?.code || '');
    if (/CLOSED|CANCEL/.test(code)) return 'Bank payment cancelled. Nothing was charged.';
    if (/OPEN_FAILED/.test(code)) return 'The bank window could not open. Allow pop-ups for this site, then try again.';
    return 'The bank payment could not be completed. Try again or use another payment method.';
  }
  async function payWithBank(button) {
    if (!canStart() || !localPaymentInstance) return;
    const quote = activeQuote;
    const local = quote.localPayment;
    const paymentType = button.dataset.paymentType;
    const countryCode = button.dataset.countryCode;
    const billing = quote.billingAddress || {};
    const email = container.querySelector('[data-billing-email]')?.value || quote.email;
    const amount = Number(local.amount).toFixed(2);
    const bankFeedback = container.querySelector('[data-local-feedback]');
    freeze(true);
    startJourney('bank');
    // paymentTypeCountryCode is the country the local method belongs to (iDEAL is NL, Bancontact is BE). The bank list depends on it.
    const startOptions = {
      paymentType, paymentTypeCountryCode: countryCode, amount, currencyCode: 'EUR', email,
      address: { countryCode }, fallback: { url: window.location.href, buttonText: 'Return to Merchant & Co.' },
    };
    let started = false;
    let payload;
    try {
      const instance = await localPaymentInstance;
      payload = await instance.startPayment({
        ...startOptions, givenName: billing.givenName, surname: billing.surname,
        onPaymentStart: async (data, start) => {
          started = true;
          await request('/api/storefront/local-payment/start', { quoteId: quote.id, paymentId: data.paymentId });
          narrate({ title: 'Bank window opened', business: 'The shopper is taken to their bank to approve the payment.', technical: 'localPayment.startPayment, onPaymentStart', kind: 'info', stage: 'payment-details', endpoint: 'localPayment.startPayment()', request: { paymentType, amount, currencyCode: 'EUR' }, response: { paymentId: data.paymentId } });
          start();
        },
      });
    } catch (error) {
      // Braintree's code, message and details go to the panel's Technical view. The shopper gets a plain line.
      narrate({
        title: started ? 'Bank payment not completed' : 'Bank payment did not start', kind: 'error', stage: 'payment-details',
        business: started ? bankMessage(error) : 'The bank payment could not start. This Sandbox may not have iDEAL or Bancontact switched on for the euro account.',
        technical: `localPayment.startPayment: ${error?.code || 'error'}`, endpoint: 'localPayment.startPayment()', request: startOptions,
        response: { code: error?.code, message: error?.message, details: error?.details },
      });
      if (bankFeedback) bankFeedback.textContent = started ? bankMessage(error) : 'The bank payment could not start. Try again or use another payment method.';
      freeze(false);
      return;
    }
    narrate({ title: 'Bank payment approved', business: 'The shopper approved the payment at their bank.', technical: 'localPayment.startPayment: nonce received', kind: 'done', stage: 'payment-details', endpoint: 'localPayment.startPayment()', response: { type: payload.type, nonce: payload.nonce } });
    try { await complete(payload.nonce, { localPayment: { paymentType }, savePaymentMethod: false }); }
    catch (error) { feedback.textContent = error.message; freeze(false); }
  }

  try {
    if (!window.braintree) throw new Error('Payment scripts could not load. Check your connection and refresh.');
    if (container) {
      if (demoForm) { demoForm.elements.type.value = container.dataset.initialType || 'subscription'; toggleDemoFields(); demoForm.addEventListener('submit', event => event.preventDefault()); demoForm.addEventListener('input', () => { toggleDemoFields(); refreshQuote(); }); }
      document.querySelectorAll('.storage-pill, .colour-pill, .contract-pill, .topup-pill, .threshold-pill').forEach(button => button.addEventListener('click', () => refreshQuote()));
      document.querySelector('[data-monthly-limit]')?.addEventListener('input', () => refreshQuote());
      consent?.addEventListener('change', () => { feedback.textContent = ''; updateControls(); });
      // The page's own stage. Plans skip Basket and Checkout from the start, since there is no basket for a plan.
      setStage(pageStage, loadSkipped);
      refreshQuote();
    }
    tokenData = await request('/api/storefront/client-token');
    // Only payment pages narrate. Other pages load the token for Pay Later messages alone, and order confirmation must end on "Order confirmed".
    if (container) narrate({ title: 'Payment connection ready', business: tokenData.returningCustomer ? 'Connected to Braintree for a returning customer.' : 'Connected to Braintree.', technical: tokenData.returningCustomer ? 'clientToken.generate with customerId' : 'clientToken.generate', kind: 'done', stage: pageStage, endpoint: 'GET /api/storefront/client-token', request: tokenData.trace?.[0]?.request, response: tokenData.trace?.[0]?.response });
    client = await braintree.client.create({ authorization: tokenData.clientToken });
    renderLocalPayments().catch(() => {});
    const results = await Promise.allSettled([setupWallet(), setupCards(), setupSavedMethods(), setupApplePay(), setupGooglePay()]);
    if (results[0].status === 'rejected') { feedback.textContent = 'PayPal checkout is unavailable. Refresh the page to try again.'; collapseStrips(); }
    if (results[1].status === 'rejected' && cardFeedback) cardFeedback.textContent = 'Card payments are currently unavailable. Choose another payment option.';
    const availability = container?.querySelector('[data-wallet-availability]');
    if (availability) {
      // Each wallet's line shows only while that wallet is not offered on this device.
      const notes = [];
      if (!results[3].value) notes.push('Apple Pay appears in Safari on Apple devices, on secure (HTTPS) pages.');
      if (!results[4].value) notes.push('Google Pay appears in supported browsers when enabled for this store.');
      availability.textContent = notes.join(' ');
    }
  } catch (error) { feedback.textContent = error.message; collapseStrips(); if (cardFeedback) cardFeedback.textContent = 'Card payments are currently unavailable.'; freeze(false); }
})();
