// The checkout steps (account, shipping, payment) and the confirmation page. Mounted at /checkout by app.js, which passes in the shared store and billing service.
const express = require('express');
const { basketItems, total: basketTotal } = require('../services/storefront-quote');
const { isValidEmail } = require('../services/validation');
const { personaSummary, personaView, prepareSignedInCheckout } = require('../services/personas');

const SHIPPING_FIELDS = ['firstName', 'lastName', 'line1', 'city', 'postcode', 'country'];
const SHIPPING_OPTIONAL_FIELDS = ['line2', 'phone'];
const SUPPORTED_COUNTRIES = ['GB', 'IE'];

function getCartSummary(req) {
  const cart = basketItems(req.session.cart);
  const total = basketTotal(cart);
  return { cart, total, isEmpty: cart.length === 0 };
}

// The reference is the first eight hex characters of the quote ID that the sale carries as its order ID, so the presenter can point at it.
function orderReference(quoteId) {
  const match = typeof quoteId === 'string' ? /^([0-9a-f]{8})/i.exec(quoteId) : null;
  return match ? `MC-${match[1].toUpperCase()}` : undefined;
}

// Step 1: Account. Signed-in customers already have an account and an address, so they go straight to payment.
function showAccount(req, res) {
  const { cart, total, isEmpty } = getCartSummary(req);
  if (isEmpty) return res.redirect('/cart');
  prepareSignedInCheckout(req);
  if (personaSummary(req).signedIn) return res.redirect('/checkout/payment');
  res.render('checkout-account', { title: 'Checkout', cart, total, persona: personaSummary(req), account: req.session.checkoutAccount });
}

function saveAccount(req, res) {
  // A signed-in shopper continues with the account they are signed in to, so no email is typed.
  if (personaSummary(req).signedIn) {
    prepareSignedInCheckout(req);
    return res.redirect('/checkout/payment');
  }
  const { email } = req.body;
  if (!isValidEmail(email)) return res.status(400).send('Enter a valid email address.');
  req.session.checkoutAccount = { type: 'guest', email };
  res.redirect('/checkout/shipping');
}

// Step 2: Shipping
function showShipping(req, res) {
  const { cart, total, isEmpty } = getCartSummary(req);
  if (isEmpty) return res.redirect('/cart');
  prepareSignedInCheckout(req);
  if (!req.session.checkoutAccount) return res.redirect('/checkout');
  const shipping = req.session.checkoutShipping || {};
  res.render('checkout-shipping', { title: 'Shipping | Checkout', cart, total, shipping, persona: personaSummary(req), account: req.session.checkoutAccount });
}

function saveShipping(req, res) {
  prepareSignedInCheckout(req);
  if (!req.session.checkoutAccount) return res.redirect('/checkout');
  if (SHIPPING_FIELDS.some(field => typeof req.body[field] !== 'string' || !req.body[field].trim())) return res.status(400).send('Complete the required shipping details.');
  if (!SUPPORTED_COUNTRIES.includes(req.body.country)) return res.status(400).send('Choose a supported delivery country.');
  req.session.checkoutShipping = Object.fromEntries([...SHIPPING_FIELDS, ...SHIPPING_OPTIONAL_FIELDS].map(field => [field, typeof req.body[field] === 'string' ? req.body[field].trim() : '']));
  delete req.session.storefrontQuote;
  res.redirect('/checkout/payment');
}

// Step 3: Billing & Payment. The payment itself is taken by the Braintree script through /api/storefront.
function showPayment(req, res, billing) {
  const { cart, total, isEmpty } = getCartSummary(req);
  if (isEmpty) return res.redirect('/cart');
  prepareSignedInCheckout(req);
  if (!req.session.checkoutShipping) return res.redirect('/checkout/shipping');
  const shipping = req.session.checkoutShipping || {};
  res.render('checkout-payment', { title: 'Payment | Checkout', cart, total, shipping, storefrontPayment: true, persona: personaView(req, billing), account: req.session.checkoutAccount });
}

// A plain form post cannot place an order: payment goes through Braintree in the page.
function rejectPaymentPost(req, res) {
  res.status(400).json({ error: 'Complete payment through Braintree before placing your order.' });
}

// Confirmation. The Braintree transaction ID is never shown; the order reference stands in for it.
function showConfirmation(req, res, store) {
  const order = req.session.lastOrder;
  if (!order) return res.redirect('/');
  const agreement = order.agreementId ? store.get('agreement', order.agreementId, req.session.billingOwner) : undefined;
  const reference = orderReference(order.quoteId);
  res.render('checkout-confirmation', { title: 'Order confirmed | Checkout', order: { ...order, ...(agreement ? { billingStatus: agreement.status } : {}), ...(reference ? { orderReference: reference } : {}) } });
}

function createCheckoutRouter({ store, billing }) {
  const router = express.Router();
  router.get('/', showAccount);
  router.post('/account', saveAccount);
  router.get('/shipping', showShipping);
  router.post('/shipping', saveShipping);
  router.get('/payment', (req, res) => showPayment(req, res, billing));
  router.post('/payment', rejectPaymentPost);
  router.get('/confirmation', (req, res) => showConfirmation(req, res, store));
  return router;
}

module.exports = createCheckoutRouter;
