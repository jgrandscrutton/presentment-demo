// The billing dashboard's read model for one shopper: saved methods, agreements and recent payments, with money as pounds text.
// Used by billing-service.js, whose summary feeds the billing API and the checkout persona.
const { pounds } = require('./common');

// Only the shopper's own records are read. Attempts still processing, needing review or declined are listed beside the payments.
function billingSummary(store, owner) {
  return {
    methods: store.list('method', owner).filter(value => !value.removed).map(({ id, label, type }) => ({ id, label, type })),
    agreements: store.list('agreement', owner).map(({ id, billing, status, engine, nextDue, balancePence, accruedPence, lastError, methodId }) => ({ id, name: billing.name, type: billing.type, amount: pounds(billing.amountPence), frequency: billing.frequency, status, engine, nextDue, balance: pounds(balancePence), accrued: pounds(accruedPence), lastError, methodId })),
    payments: [...store.list('payment', owner), ...store.list('attempt', owner).filter(value => ['processing', 'review', 'declined'].includes(value.status))].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50).map(({ id, amount, description, status, createdAt }) => ({ id, amount, description, status, createdAt })),
  };
}

module.exports = { billingSummary };
