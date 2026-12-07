const express = require('express');
const exphbs = require('express-handlebars');
const path = require('path');
const logger = require('morgan');
const session = require('express-session');
const { randomUUID } = require('node:crypto');
const { store, billing } = require('./config/payment-runtime');
const { environment: braintreeEnvironment, buyerCountryFor } = require('./config/braintree-environment');
const { createRoutingDemoApp } = require('./routing-demo');
const { formatMoney, formatEuro } = require('./services/format');
const { personaSummary } = require('./services/personas');
// The console's presenter bar partial is shared with the storefront layout.
const CONSOLE_PARTIALS_DIRECTORY = path.join(__dirname, 'routing-demo', 'views', 'partials', 'console');

const storeRouter = require('./routes/store');
const basicRouter = require('./routes/basic')
const apiRouter = require('./routes/api');

const app = express();

app.set('views', path.join(__dirname, 'views'));
app.engine('hbs', exphbs.engine({ 
  extname: '.hbs',
  defaultLayout: 'main',
  partialsDir: [
    path.join(__dirname, 'views', 'partials'),
    { dir: CONSOLE_PARTIALS_DIRECTORY, namespace: 'console' },
  ],
  helpers: {
    eq: (a, b) => a === b,
    gt: (a, b) => a > b,
    incremented: n => n + 1,
    decremented: n => Math.max(0, n - 1),
    money: formatMoney,
    euro: formatEuro,
    itemTotal: (price, quantity) => formatMoney(Math.round(price * 100) * quantity / 100),
  }
}));
app.set('view engine', 'hbs');

app.use(logger('dev'));
// Merchant console (/demo, /api/demo, /health): parsed, guarded and answered
// entirely inside its own sub-app, before the storefront's parsers and session,
// so console requests never create or reuse shopper sessions.
app.use(createRoutingDemoApp());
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
  // Header and drawer placement for the shared layout (views/layouts/main.hbs).
  res.locals.navCurrent = /^\/devices(\/|$)/.test(req.path) ? 'devices' : (/^\/plans(\/|$)/.test(req.path) ? 'plans' : '');
  res.locals.drawerSide = /^\/(devices\/[^/]+|cart)\/?$/.test(req.path) ? 'left' : 'right';
  next();
});

app.use('/api/storefront', require('./routes/storefront-payment')(require('./config/braintree'), { store, billing }));
app.use('/api/billing', require('./routes/billing')({ store, billing }));
app.get('/billing', (req, res) => res.render('billing', { title: 'Your billing', billingDashboard: true }));
app.use('/checkout', require('./routes/checkout'));
app.use('/cart', require('./routes/cart'));
app.use('/devices', require('./routes/devices'));
app.use('/plans', require('./routes/plans'));
app.use('/', require('./routes/index'));
app.use('/', storeRouter);
app.use('/basic', basicRouter);
app.use('/api', apiRouter)
// Unknown storefront pages get the storefront 404 inside the main layout (API paths keep their own JSON responses).
app.use((req, res, next) => {
  if (req.path === '/api' || req.path.startsWith('/api/')) return next();
  res.status(404).render('404', { title: 'Page not found', notFound: true });
});

module.exports = app;
