const { randomUUID } = require('node:crypto');

// The storefront's three shopper personas, switched from the header by account managers.
// Only the returning customer has a Braintree Sandbox customer and a saved card; the others start empty.
const RETURNING_OWNER = 'demo-returning-customer';
const PROVISION_FAILED = 'Could not set up the returning customer in the Braintree Sandbox. Check the Sandbox keys, then try again.';
// 2701 is Braintree's frictionless 3D Secure pass card, so the saved-card checkout passes the bank check.
const RETURNING_CARD = Object.freeze({ number: '4000000000002701', expirationDate: '01/2029', cvv: '123' });

const PERSONAS = Object.freeze({
  guest: Object.freeze({ mode: 'guest', name: 'Guest', signedIn: false }),
  'first-time': Object.freeze({
    mode: 'first-time', name: 'Alex Morgan', signedIn: true,
    firstName: 'Alex', lastName: 'Morgan', email: 'alex.morgan@example.com',
    address: Object.freeze({ phone: '+44 7700 900111', line1: '48 Sample Lane', line2: '', city: 'Bristol', postcode: 'BS1 4DJ', country: 'GB' }),
  }),
  returning: Object.freeze({
    mode: 'returning', name: 'Jordan Lee', signedIn: true,
    firstName: 'Jordan', lastName: 'Lee', email: 'jordan.lee@example.com',
    address: Object.freeze({ phone: '+44 7700 900222', line1: '12 Example Road', line2: '', city: 'Leeds', postcode: 'LS1 4AP', country: 'GB' }),
  }),
});

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

function currentMode(req) {
  return Object.hasOwn(PERSONAS, req.session?.persona) ? req.session.persona : 'guest';
}

// What the header and the checkout pages need, with no saved-method lookup.
function personaSummary(req) {
  const persona = PERSONAS[currentMode(req)];
  return { mode: persona.mode, name: persona.name, email: persona.email, signedIn: persona.signedIn };
}

// The summary plus the saved methods for this shopper, for the checkout payment step and the persona endpoint.
function personaView(req, billing) {
  const summary = personaSummary(req);
  const savedMethods = summary.signedIn
    ? billing.summary(req.session.billingOwner).methods.map(({ id, label, type }) => ({ id, label, type }))
    : [];
  return { ...summary, canSaveCard: summary.signedIn, savedMethods };
}

// Creates the returning customer once, in the Sandbox, with the test card saved to it. Later switches reuse it.
async function provisionReturningCustomer({ gateway, store, billing }) {
  const existing = store.get('customer', RETURNING_OWNER, RETURNING_OWNER);
  if (existing?.ready) return existing;
  const lock = store.lock(`provision:${RETURNING_OWNER}`);
  if (!lock) throw httpError('The returning customer is being set up. Try again shortly.', 409);
  try {
    const current = store.get('customer', RETURNING_OWNER, RETURNING_OWNER);
    if (current?.ready) return current;
    const persona = PERSONAS.returning;
    let result;
    try {
      // The request carries no customer id, so Braintree assigns one. Card details are never logged or stored.
      result = await gateway.customer.create({
        firstName: persona.firstName, lastName: persona.lastName, email: persona.email,
        creditCard: { ...RETURNING_CARD, cardholderName: `${persona.firstName} ${persona.lastName}`, options: { verifyCard: false } },
      });
    } catch {
      result = undefined;
    }
    const customer = result?.success ? result.customer : undefined;
    const card = customer?.creditCards?.[0];
    if (!customer?.id || !card) throw httpError(PROVISION_FAILED, 502);
    billing.saveMethod(RETURNING_OWNER, card, 'CreditCard', customer.id);
    return store.put('customer', RETURNING_OWNER, RETURNING_OWNER, { id: customer.id, owner: RETURNING_OWNER, email: persona.email, ready: true });
  } finally {
    store.unlock(`provision:${RETURNING_OWNER}`, lock);
  }
}

// Switches the session to a persona. Provisioning happens first, so a failure leaves the session as it was.
// services: { gateway, store, billing }. The first-time and guest owners are new on each switch, so they start empty.
async function applyPersona(req, mode, services) {
  if (!Object.hasOwn(PERSONAS, mode)) throw httpError('Choose guest, first-time or returning customer.', 400);
  if (mode === 'returning') await provisionReturningCustomer(services);
  req.session.persona = mode;
  req.session.billingOwner = mode === 'returning' ? RETURNING_OWNER : randomUUID();
  delete req.session.checkoutAccount;
  delete req.session.checkoutShipping;
  delete req.session.storefrontQuote;
  return personaSummary(req);
}

// Signed-in personas arrive at checkout already known: the account is set and the address is prefilled, which the shopper can still edit.
// Guests change nothing here, so they still enter an email and an address.
function prepareSignedInCheckout(req) {
  const persona = PERSONAS[currentMode(req)];
  if (!persona.signedIn) return;
  req.session.checkoutAccount ||= { type: 'signed-in', email: persona.email, name: persona.name };
  req.session.checkoutShipping ||= { firstName: persona.firstName, lastName: persona.lastName, ...persona.address };
}

module.exports = { PERSONAS, RETURNING_OWNER, applyPersona, personaSummary, personaView, prepareSignedInCheckout, currentMode };
