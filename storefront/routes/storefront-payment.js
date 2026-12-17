// The storefront payment API (/api/storefront): quotes, Braintree client token, Pay by bank, payment and persona switching.
// Built by app.js with the shared store and billing service; tests build it with their own.
const express = require('express');
const { randomUUID } = require('node:crypto');
const { quote, demoQuote, localPaymentTerms, publicLocalPayment, LOCAL_PAYMENT_METHODS } = require('../services/storefront-quote');
const { createPaymentStore } = require('../services/payment-store');
const { createBillingService } = require('../services/billing-service');
const { applyPersona, personaSummary, personaView } = require('../services/personas');
const { httpError } = require('../services/http-error');
const { isValidEmail } = require('../services/validation');
const { requireLocalConsole } = require('../../console');

const QUOTE_LIFETIME_MS = 30 * 60 * 1000;
const CHANGED_CHECKOUT = 'Your checkout has changed or expired. Refresh the page and try again.';
const GUEST_PLAN_MESSAGE = 'Plans save a payment method, so guests cannot buy one. Switch to first-time or returning customer to continue.';

// Local payment methods are offered for one-off basket and device orders, when an active EUR account exists.
async function localPaymentOffer(selected, billing) {
  if (selected.billing || !(Number(selected.amount) > 0)) return undefined;
  try {
    const account = await billing.merchantAccount('EUR');
    return localPaymentTerms(selected, account.id);
  } catch {
    return undefined;
  }
}

// Pay by bank is chosen with { localPayment: { paymentType } }. The amount always comes from the quote, never from the browser.
function localPaymentChoice(body, prepared) {
  if (body.localPayment === undefined) return undefined;
  const choice = body.localPayment;
  if (!choice || typeof choice !== 'object' || !LOCAL_PAYMENT_METHODS.includes(choice.paymentType)) throw httpError('Choose iDEAL or Bancontact.', 400);
  if (body.amount !== undefined || choice.amount !== undefined) throw httpError('The bank payment amount comes from your order and cannot be changed in the browser.', 400);
  if (!prepared.localPayment || !prepared.localPayment.methods.includes(choice.paymentType)) throw httpError('Pay by bank is not available for this order.', 409);
  return { paymentType: choice.paymentType };
}

// app.js passes the shared store and billing service. Without them, the router falls back to a private in-memory store (tests rely on this).
function createStorefrontPaymentRouter(options = {}) {
  const { gateway } = options;
  const store = options.store || createPaymentStore(':memory:');
  const billing = options.billing || createBillingService({ gateway, store });
  const router = express.Router();
  router.use((req, res, next) => {
    req.session.billingOwner ||= randomUUID();
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.post('/quote', async (req, res) => {
    try {
      const selected = req.body.kind === 'demo' ? demoQuote(req.body) : quote(req.body, req.session.cart);
      if (selected.kind === 'cart') req.session.cartVersion ||= randomUUID();
      const prepared = {
        ...selected, id: randomUUID(), createdAt: Date.now(),
        account: req.session.checkoutAccount,
        shipping: req.session.checkoutShipping,
        cartFingerprint: selected.kind === 'cart' ? JSON.stringify(req.session.cart || []) : undefined,
        cartVersion: selected.kind === 'cart' ? req.session.cartVersion : undefined,
        localPayment: await localPaymentOffer(selected, billing),
      };
      store.put('quote', prepared.id, req.session.billingOwner, prepared);
      req.session.storefrontQuote = prepared;
      const shipping = req.session.checkoutShipping;
      res.json({
        id: prepared.id, amount: prepared.amount, currency: prepared.currency,
        paymentOptions: prepared.paymentOptions, consentText: prepared.consentText,
        email: req.session.checkoutAccount?.email,
        billingAddress: shipping ? { givenName: shipping.firstName, surname: shipping.lastName, streetAddress: shipping.line1, extendedAddress: shipping.line2, locality: shipping.city, postalCode: shipping.postcode, countryCodeAlpha2: shipping.country } : undefined,
        localPayment: publicLocalPayment(prepared.localPayment),
      });
    } catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not prepare your payment.' }); }
  });
  router.get('/client-token', async (req, res) => {
    try {
      const account = await billing.merchantAccount();
      const customer = store.get('customer', req.session.billingOwner, req.session.billingOwner);
      const result = await gateway.clientToken.generate({ merchantAccountId: account.id, ...(customer?.ready ? { customerId: customer.id } : {}) });
      // The flag says only that a saved PayPal account exists for this shopper; it carries no id.
      const returningCustomer = customer?.ready === true;
      const returningPayPal = returningCustomer && billing.hasSavedPayPal(req.session.billingOwner) === true;
      res.json({ clientToken: result.clientToken, googleMerchantId: process.env.GOOGLE_PAY_MERCHANT_ID || undefined, environment: 'TEST', returningCustomer, returningPayPal });
    } catch (error) { res.status(error.status || 502).json({ error: error.status ? error.message : 'Could not connect to Braintree. Wait a moment, then try again.' }); }
  });
  // Stores the payment id that Braintree issues when a bank payment starts, so the approval that follows belongs to this quote.
  router.post('/local-payment/start', (req, res) => {
    try {
      const owner = req.session.billingOwner;
      const { quoteId, paymentId } = req.body || {};
      const prepared = typeof quoteId === 'string' ? store.get('quote', quoteId, owner) : undefined;
      if (!prepared?.localPayment) throw httpError('Pay by bank is not available for this order. Refresh the page and try again.', 409);
      if (store.get('receipt', quoteId, owner)) throw httpError('This order is already paid.', 409);
      if (Date.now() - prepared.createdAt > QUOTE_LIFETIME_MS) throw httpError(CHANGED_CHECKOUT, 409);
      if (typeof paymentId !== 'string' || !/^\S{4,200}$/.test(paymentId)) throw httpError('Braintree did not start the bank payment. Try again.', 400);
      store.update('quote', quoteId, owner, value => ({ ...value, localPayment: { ...value.localPayment, paymentId } }));
      res.json({ ok: true });
    } catch (error) {
      res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not start the bank payment. Try again.' });
    }
  });
  router.post('/pay', async (req, res) => {
    try {
      const owner = req.session.billingOwner;
      const { quoteId } = req.body;
      const prepared = typeof quoteId === 'string' ? store.get('quote', quoteId, owner) : undefined;
      if (!prepared) return res.status(409).json({ error: CHANGED_CHECKOUT });
      let receipt = store.get('receipt', quoteId, owner);
      if (!receipt) {
        if (Date.now() - prepared.createdAt > QUOTE_LIFETIME_MS || (prepared.kind === 'cart' && (prepared.cartVersion !== req.session.cartVersion || prepared.cartFingerprint !== JSON.stringify(req.session.cart || [])))) return res.status(409).json({ error: CHANGED_CHECKOUT });
        const email = req.body.email || req.session.checkoutAccount?.email;
        if (email && !isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
        // Guests never vault: a plan always saves a method, so a guest cannot start one, and only signed-in shoppers can ask to save a card.
        const signedIn = personaSummary(req).signedIn;
        if (prepared.billing && !signedIn) return res.status(409).json({ error: GUEST_PLAN_MESSAGE });
        const localPayment = localPaymentChoice(req.body, prepared);
        receipt = await billing.checkout({ prepared, owner, nonce: req.body.nonce, savedMethodId: req.body.savedMethodId, billingConsent: req.body.billingConsent === true, savePaymentMethod: signedIn && req.body.savePaymentMethod === true, email, localPayment });
      }
      await new Promise((resolve, reject) => req.session.reload(error => error ? reject(error) : resolve()));
      req.session.lastOrder = receipt;
      if (prepared.kind === 'cart' && req.session.cartVersion === prepared.cartVersion) {
        req.session.cart = [];
        delete req.session.cartVersion;
        delete req.session.checkoutAccount;
        delete req.session.checkoutShipping;
      }
      delete req.session.storefrontQuote;
      await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
      res.json({ success: true, redirect: '/checkout/confirmation', billingStatus: receipt.billingStatus });
    } catch (error) {
      res.status(error.status || 502).json({ error: error.status ? error.message : 'Braintree could not complete checkout. Wait a moment, then try again.' });
    }
  });
  // The current shopper: name, signed-in state and saved methods. Guests always have none.
  router.get('/persona', (req, res) => {
    res.json(personaView(req, billing));
  });
  // Switches the shopper. The first switch to returning creates the Sandbox customer; a failure leaves the session unchanged.
  // Only the presenting computer may switch the shared session, as for the merchant console. Anyone may read it.
  router.post('/persona', requireLocalConsole(), async (req, res) => {
    try {
      await applyPersona(req, req.body?.mode, { gateway, store, billing });
      await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
      res.json(personaView(req, billing));
    } catch (error) {
      res.status(error.status || 502).json({ error: error.status ? error.message : 'Could not switch customer. Try again.' });
    }
  });
  return router;
}

module.exports = createStorefrontPaymentRouter;
