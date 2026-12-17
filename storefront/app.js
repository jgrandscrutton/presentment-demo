// The storefront Express app: views, shared locals, the merchant console mount and every storefront route.
// server.js starts it; the storefront and console tests and the verify tool load it as a module.
const express = require('express');
const exphbs = require('express-handlebars');
const path = require('path');
const logger = require('morgan');
const session = require('express-session');
const { randomUUID } = require('node:crypto');
const { store, billing } = require('./config/payment-runtime');
const gateway = require('./config/braintree');
const { environment: braintreeEnvironment, buyerCountryFor } = require('./config/braintree-environment');
const { createConsoleApp, CONSOLE_NAV } = require('../console');
const { formatMoney, formatEuro } = require('./services/format');
const { NAV_LINKS, drawerSideFor, navCurrentFor } = require('./nav');
const { personaSummary } = require('./services/personas');
const createStorefrontPaymentRouter = require('./routes/storefront-payment');
const createBillingRouter = require('./routes/billing');
const createCheckoutRouter = require('./routes/checkout');
const cartRouter = require('./routes/cart');
const devicesRouter = require('./routes/devices');
const plansRouter = require('./routes/plans');
const homeRouter = require('./routes/index');
const legacyRouter = require('./routes/legacy');
const createApiRouter = require('./routes/api');

const app = express();

// The billing service is shared with server.js, which runs its reconciliation at start-up.
app.set('billing', billing);

app.set('views', path.join(__dirname, 'views'));
app.engine('hbs', exphbs.engine({
  extname: '.hbs',
  defaultLayout: 'main',
  partialsDir: path.join(__dirname, 'views', 'partials'),
  helpers: {
    eq: (a, b) => a === b,
    gt: (a, b) => a > b,
    incremented: n => n + 1,
    decremented: n => Math.max(0, n - 1),
    money: formatMoney,
    euro: formatEuro,
    itemTotal: (price, quantity) => formatMoney(Math.round(price * 100) * quantity / 100),
  },
}));
app.set('view engine', 'hbs');
// The Merchant console menu in the layout reads the console's page registry.
app.locals.consoleNav = CONSOLE_NAV;

app.use(logger('dev'));
// Merchant console (/demo, /api/demo, /health): parsed, guarded and answered
// entirely inside its own sub-app, before the storefront's parsers and session,
// so console requests never create or reuse shopper sessions.
app.use(createConsoleApp());
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  secret: process.env.SESSION_SECRET || store.secret(),
  store: store.sessions,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 30 * 24 * 60 * 60 * 1000 },
}));
app.use((req, res, next) => {
  req.session.billingOwner ||= randomUUID();
  res.locals.cartCount = (req.session.cart || []).reduce((sum, item) => sum + item.quantity, 0);
  res.locals.buyerCountry = buyerCountryFor(braintreeEnvironment);
  res.locals.persona = personaSummary(req);
  res.locals.navLinks = NAV_LINKS;
  res.locals.navCurrent = navCurrentFor(req.path);
  res.locals.drawerSide = drawerSideFor(req.path);
  next();
});

app.use('/api/storefront', createStorefrontPaymentRouter({ gateway, store, billing }));
app.use('/api/billing', createBillingRouter({ store, billing }));
app.get('/billing', (req, res) => res.render('billing', { title: 'Your billing', billingDashboard: true }));
app.use('/checkout', createCheckoutRouter({ store, billing }));
app.use('/cart', cartRouter);
app.use('/devices', devicesRouter);
app.use('/plans', plansRouter);
app.use('/', homeRouter);
app.use('/', legacyRouter);
app.use('/api', createApiRouter({ gateway, store, billing }));
// Unknown storefront pages get the storefront 404 inside the main layout (API paths keep their own JSON responses).
app.use((req, res, next) => {
  if (req.path === '/api' || req.path.startsWith('/api/')) return next();
  res.status(404).render('404', { title: 'Page not found', notFound: true });
});

module.exports = app;
