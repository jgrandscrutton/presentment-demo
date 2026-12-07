(async function () {
  const container = document.querySelector('[data-storefront-payment]');
  const messageElements = [...document.querySelectorAll('[data-paylater-message]')];
  if (!container && !messageElements.length) return;
  const feedback = container?.querySelector('[data-payment-feedback]') || document.createElement('p');
  const cardFeedback = container?.querySelector('[data-card-feedback]');
  const cardButton = container?.querySelector('[data-card-submit]');
  const demoForm = container?.querySelector('[data-demo-billing]');
  const recurring = ['plan', 'demo'].includes(container?.dataset.kind);
  const consent = container?.querySelector('[data-billing-consent]');
  // One-time pages (device, basket) take the returning PayPal customer; Vault pages (plans, /basic) never do.
  const oneTime = !recurring && ['device', 'cart'].includes(container?.dataset.kind);
  // Presenter-only "What's happening" log. A no-op when the drawer script is not loaded, and it never breaks a payment.
  const narrate = step => { try { window.MerchantNarration?.step(step); } catch { /* the drawer is optional */ } };
  // A message's band (data-paylater-band) collapses with it, so a message that never shows leaves no empty band.
  const collapseBand = element => { const band = element?.closest?.('[data-paylater-band]'); if (band) band.hidden = true; };
  // Every failure path hides every slot and its band, so no empty or reserved space stays on screen.
  const collapseAll = () => { for (const element of messageElements) { element.hidden = true; collapseBand(element); } };
  // The billing terms and the consent box show "Preparing the billing terms…" while the quote loads, and hide again when it fails, so that line never sits on a page whose payments failed.
  const billingRows = () => [...document.querySelectorAll('[data-billing-terms], [data-billing-consent]')].map(element => element.closest('[data-billing-terms], label') || element);
  const showBillingRows = visible => { for (const row of billingRows()) row.hidden = !visible; };
  const walletActions = [];
  let activeQuote, client, tokenData, quoteWork = Promise.resolve(), quoteVersion = 0;
  let busy = false, cardReady = false, quoteReady = false, threeDSecurePromise;
  let localPaymentInstance = null;
  let savedMethods = [], savedSelect = null, savedButton = null;

  async function request(url, body) {
    const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'This payment option is unavailable. Please try again.');
    return result;
  }
  function updateControls() {
    const blocked = busy || !quoteReady || (recurring && !consent?.checked);
    if (cardButton) cardButton.disabled = blocked || !cardReady;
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
        showBillingRows(true);
        feedback.textContent = '';
        renderLocalPayments().catch(() => {});
        labelSavedButton();
        labelPlanSubmit();
      } catch (error) { if (version === quoteVersion) { feedback.textContent = error.message; showBillingRows(false); } }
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
    narrate({ title: 'Payment sent to Braintree', business: 'Our server is asking Braintree to take the payment.', technical: recurring ? 'paymentMethod.create, subscription.create' : 'transaction.sale', kind: 'info' });
    let result;
    try {
      result = await request('/api/storefront/pay', {
        quoteId: activeQuote.id, nonce, savedMethodId: options.savedMethodId,
        billingConsent: consent?.checked === true,
        savePaymentMethod: options.savePaymentMethod === true,
        ...(options.localPayment ? { localPayment: options.localPayment } : {}),
        email: container.querySelector('[data-billing-email]')?.value || undefined,
      });
    } catch (error) {
      narrate({ title: 'Payment not completed', business: 'The payment did not go through. The payment record has the details.', technical: 'transaction.sale: not approved', kind: 'error' });
      throw error;
    }
    narrate(braintreeAnswer(result.billingStatus));
    narrate({ title: 'Order confirmed', business: 'Your order is confirmed.', technical: 'checkout confirmation page', kind: 'success' });
    if (options.redirect !== false) window.location.assign(result.redirect);
    return result;
  }
  function getThreeDSecure() {
    threeDSecurePromise ||= braintree.threeDSecure.create({ client, version: 2 });
    return threeDSecurePromise;
  }
  async function authenticate(payload) {
    const threeDSecure = await getThreeDSecure();
    let verified;
    try {
      verified = await threeDSecure.verifyCard({
        amount: activeQuote.amount, nonce: payload.nonce, bin: payload.details?.bin || payload.bin,
        email: container.querySelector('[data-billing-email]')?.value || activeQuote.email,
        billingAddress: activeQuote.billingAddress, onLookupComplete: (_data, next) => next(),
      });
    } catch (error) {
      narrate({ title: 'Bank check did not complete', business: 'The payment was not sent. Try again or use another payment method.', technical: 'threeDSecure.verifyCard: error', kind: 'error' });
      throw error;
    }
    const shifted = Boolean(verified.liabilityShifted ?? verified.threeDSecureInfo?.liabilityShifted);
    if (shifted) narrate({ title: 'Bank check passed', business: 'The shopper\'s bank confirmed their identity, so fraud liability moved to the bank.', technical: 'threeDSecure.verifyCard: liabilityShifted true', kind: 'success' });
    else narrate({ title: 'Bank check did not pass', business: 'The payment was not sent. Try another card or payment method.', technical: 'threeDSecure.verifyCard: liabilityShifted false', kind: 'error' });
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
    // Placement and layout come only from the slot's own attributes, so each page's message is named in its markup.
    const placement = element.dataset.paylaterPlacement;
    const current = () => version === messageVersions.get(element) && slot.isConnected;
    try {
      const message = paypal.Messages({
        ...(amount ? { amount: Number(amount) } : {}),
        ...(placement ? { placement } : {}),
        style: element.dataset.paylaterLayout === 'flex' ? { layout: 'flex', ratio: '20x1', color: 'blue' } : { layout: 'text', logo: { type: 'primary' }, text: { color: 'black' } },
      });
      await message.render(slot);
      if (!current()) { try { Promise.resolve(message.close?.()).catch(() => {}); } catch { /* superseded */ } slot.remove(); return; }
      messageInstances.set(element, message);
      const shown = await whenMessageShows(slot);
      if (!current()) { slot.remove(); return; }
      // Nothing rendered means nothing shown: the slot and its band stay hidden, so no gap is left.
      if (shown) element.closest('[data-paylater-band]')?.removeAttribute('hidden');
      else { element.replaceChildren(); element.hidden = true; collapseBand(element); }
    } catch { if (current()) { element.replaceChildren(); element.hidden = true; collapseBand(element); } else slot.remove(); }
  }
  async function renderMessages() {
    if (typeof paypal.Messages !== 'function') { collapseAll(); return; }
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
    const eligible = [];
    for (const source of sources) {
      const buttons = paypal.Buttons({
        fundingSource: source,
        onInit: (_data, actions) => { walletActions.push(actions); updateControls(); },
        onClick: (_data, actions) => canStart() ? actions.resolve() : actions.reject(),
        style: { layout: 'vertical', shape: 'pill', label: 'pay', height: 45 },
        [recurring ? 'createBillingAgreement' : 'createOrder']: async () => {
          if (!canStart()) throw new Error('Review the checkout details.');
          freeze(true);
          try { return await wallet.createPayment(activeQuote.paymentOptions); }
          catch (error) { freeze(false); feedback.textContent = error.message; throw error; }
        },
        onApprove: async data => {
          narrate(recurring
            ? { title: 'Approved for future charges', business: 'The shopper agreed to PayPal billing for future charges.', technical: 'paypalCheckout.tokenizePayment, vault: true', kind: 'done' }
            : { title: 'Approved in PayPal', business: 'The shopper approved the payment in PayPal.', technical: 'paypalCheckout.tokenizePayment', kind: 'done' });
          try { const payload = await wallet.tokenizePayment(data); await complete(payload.nonce); }
          catch (error) { feedback.textContent = error.message; freeze(false); }
        },
        onCancel: () => { feedback.textContent = 'Payment cancelled. You can continue when ready.'; freeze(false); },
        onError: () => { feedback.textContent = 'PayPal could not complete checkout. Wait a moment, then try again.'; freeze(false); },
      });
      // Every eligible source gets its target in the row before any button renders, so the row does not jump in width.
      if (buttons.isEligible()) { const target = document.createElement('div'); target.className = 'paypal-target'; root.appendChild(target); eligible.push({ source, buttons, target }); }
    }
    const shown = [];
    for (const { source, buttons, target } of eligible) { await buttons.render(target); shown.push(source); }
    if (shown.includes(paypal.FUNDING.PAYPAL)) {
      narrate({ title: 'PayPal ready', business: 'PayPal is ready for checkout.', technical: 'paypalCheckout.loadPayPalSDK, Buttons.render', kind: 'done' });
      if (returning) narrate({ title: 'Returning PayPal customer', business: 'Returning customer. PayPal was asked to show the saved account.', technical: 'clientToken with customerId; autoSetDataUserIdToken: true', kind: 'done' });
      revealExpress();
    }
    if (shown.includes(paypal.FUNDING.PAYLATER)) narrate({ title: 'Pay Later available', business: 'PayPal Pay Later is available for this order.', technical: 'Buttons fundingSource: paylater, isEligible', kind: 'done' });
    updateControls();
  }
  // Braintree's wording stays in the Technical view. The shopper sees one plain line for each kind of card error.
  const CARD_ERRORS = { HOSTED_FIELDS_FIELDS_EMPTY: 'Enter your card details to continue.', HOSTED_FIELDS_FIELDS_INVALID: 'Check your card details and try again.' };
  async function tokenizeCard(fields) {
    try { return await fields.tokenize(); }
    catch (error) { throw new Error(CARD_ERRORS[error?.code] || 'We could not check your card details. Try again or choose another payment option.'); }
  }
  async function setupCards() {
    const form = container?.querySelector('[data-card-form]');
    if (!form) return;
    form.addEventListener('submit', event => event.preventDefault());
    const [fields] = await Promise.all([
      braintree.hostedFields.create({ client,
        styles: { input: { 'font-size': '16px', 'font-family': 'system-ui, sans-serif', color: '#2C2E2F' }, ':focus': { color: '#2E2DA8' }, '.invalid': { color: '#b42318' } },
        fields: { number: { container: '#card-number', placeholder: 'Card number' }, expirationDate: { container: '#card-expiry', placeholder: 'MM / YY' }, cvv: { container: '#card-cvv', placeholder: 'CVV' } },
      }), getThreeDSecure(),
    ]);
    cardReady = true;
    narrate({ title: 'Card fields ready', business: 'Card details go straight to Braintree, not our server.', technical: 'hostedFields.create', kind: 'done' });
    updateControls();
    form.addEventListener('submit', async () => {
      if (!canStart()) return;
      freeze(true);
      try {
        cardFeedback.classList.add('is-busy'); cardFeedback.textContent = 'Authenticating your card…';
        const payload = await tokenizeCard(fields);
        narrate({ title: 'Card details secured', business: 'Card details were turned into a one-time token. Our server never sees the card number.', technical: 'hostedFields.tokenize', kind: 'done' });
        const nonce = await authenticate(payload);
        await complete(nonce, { savePaymentMethod: container.querySelector('[data-save-card]')?.checked });
      }
      catch (error) { cardFeedback.textContent = error.message; feedback.textContent = ''; freeze(false); }
    });
  }
  // Money as the storefront shows it: whole pounds drop the pence, and thousands take a comma (the rule in storefront.js).
  function poundsLabel(value) {
    const pence = Math.round(Number(value) * 100);
    const pounds = Math.floor(pence / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const rest = pence % 100;
    return `£${pounds}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
  }
  // A saved card names its action and amount once the quote is ready: "Pay £1,199 with Visa ··2701" on a one-time purchase,
  // "Use Visa ··2701" while the amount is unknown, and "Use Visa ··2701 for this plan" on a plan. Other methods keep the plain wording.
  function savedButtonLabel(method) {
    if (method?.type !== 'CreditCard') return 'Use saved payment method';
    if (recurring) return `Use ${method.label} for this plan`;
    const amount = quoteReady && Number(activeQuote?.amount) > 0 ? activeQuote.amount : undefined;
    return amount ? `Pay ${poundsLabel(amount)} with ${method.label}` : `Use ${method.label}`;
  }
  function labelSavedButton() {
    if (savedButton && savedSelect) savedButton.textContent = savedButtonLabel(savedMethods.find(method => method.id === savedSelect.value));
  }
  // A plan's card button names the first payment: "Start plan · £X today", or "Start plan" when nothing is charged today.
  function labelPlanSubmit() {
    if (!cardButton || container?.dataset.kind !== 'plan' || !quoteReady) return;
    const today = Number(activeQuote?.amount) > 0;
    cardButton.textContent = today ? `Start plan · ${poundsLabel(activeQuote.amount)} today` : 'Start plan';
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
    select.value = methods[0].id;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn-outline'; button.dataset.walletAction = '';
    savedMethods = methods; savedSelect = select; savedButton = button;
    labelSavedButton();
    // One saved card needs no picker: the button names the card. The select stays in the page, so its value still sends.
    select.hidden = methods.length === 1 && methods[0].type === 'CreditCard';
    select.addEventListener('change', labelSavedButton);
    button.onclick = async () => {
      if (!canStart()) return;
      freeze(true);
      try {
        const saved = await request(`/api/billing/payment-methods/${encodeURIComponent(select.value)}/nonce`, {});
        if (saved.savedMethodId) await complete(undefined, { savedMethodId: saved.savedMethodId });
        else await complete(await authenticate(saved));
      } catch (error) { feedback.textContent = error.message; freeze(false); }
    };
    root.append(select, button); updateControls(); revealExpress();
  }
  async function setupApplePay() {
    const root = container?.querySelector('[data-express-wallets]');
    if (!root || !window.ApplePaySession || location.protocol !== 'https:' || !ApplePaySession.canMakePayments()) return false;
    const apple = await braintree.applePay.create({ client });
    const button = document.createElement('button'); button.type = 'button'; button.className = 'apple-pay-button'; button.dataset.walletAction = ''; button.setAttribute('aria-label', 'Buy with Apple Pay'); button.textContent = 'Apple Pay';
    button.onclick = () => {
      if (!canStart()) return;
      freeze(true);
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
      // Braintree's code stays in the Technical view. The shopper sees the wallet line from the page's availability note.
      narrate({ title: 'Google Pay unavailable', business: 'Google Pay is not offered on this checkout.', technical: `googlePayment.create: ${error?.code || 'error'}`, kind: 'info' });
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
      payments.loadPaymentData(paymentRequest()).then(data => googlePayment.parseResponse(data)).then(async payload => {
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
          start();
        },
      });
    } catch (error) {
      // Braintree's code stays in the Technical view. The shopper gets a plain line.
      narrate({
        title: started ? 'Bank payment not completed' : 'Bank payment did not start', kind: 'error',
        business: started ? bankMessage(error) : 'The bank payment could not start. This Sandbox may not have iDEAL or Bancontact switched on for the euro account.',
        technical: `localPayment.startPayment: ${error?.code || 'error'}`,
      });
      if (bankFeedback) bankFeedback.textContent = started ? bankMessage(error) : 'The bank payment could not start. Try again or use another payment method.';
      freeze(false);
      return;
    }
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
      refreshQuote();
    }
    tokenData = await request('/api/storefront/client-token');
    // Only payment pages narrate. Other pages load the token for Pay Later messages alone, and order confirmation must end on "Order confirmed".
    if (container) narrate({ title: 'Payment connection ready', business: tokenData.returningCustomer ? 'Connected to Braintree for a returning customer.' : 'Connected to Braintree.', technical: tokenData.returningCustomer ? 'clientToken.generate with customerId' : 'clientToken.generate', kind: 'done' });
    client = await braintree.client.create({ authorization: tokenData.clientToken });
    renderLocalPayments().catch(() => {});
    const results = await Promise.allSettled([setupWallet(), setupCards(), setupSavedMethods(), setupApplePay(), setupGooglePay()]);
    if (results[0].status === 'rejected') { feedback.textContent = 'PayPal checkout is unavailable. Refresh the page to try again.'; collapseAll(); }
    if (results[1].status === 'rejected' && cardFeedback) cardFeedback.textContent = 'Card payments are currently unavailable. Choose another payment option.';
    const availability = container?.querySelector('[data-wallet-availability]');
    if (availability) {
      // Each wallet's line shows only while that wallet is not offered on this device.
      const notes = [];
      if (!results[3].value) notes.push('Apple Pay appears in Safari on Apple devices, on secure (HTTPS) pages.');
      if (!results[4].value) notes.push('Google Pay appears in supported browsers when enabled for this store.');
      availability.textContent = notes.join(' ');
    }
  } catch (error) { feedback.textContent = error.message; collapseAll(); showBillingRows(false); if (cardFeedback) cardFeedback.textContent = 'Card payments are currently unavailable.'; freeze(false); }
})();
