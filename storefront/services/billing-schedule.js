// Dates for recurring charges and the amounts typed into the demo quote form.
// Used by the billing modules in services/billing/ (nextDate) and storefront-quote.js (parseAmountToPence).
const { httpError } = require('./http-error');

// The next charge date, a week, a month or a year on. Monthly and yearly charges keep the anchor day, or the month's last day when it is shorter.
function nextDate(value, frequency = 'monthly', anchorDay = new Date(value).getUTCDate()) {
  const date = new Date(value);
  if (frequency === 'weekly') date.setUTCDate(date.getUTCDate() + 7);
  else {
    const month = date.getUTCMonth() + (frequency === 'yearly' ? 12 : 1);
    date.setUTCDate(1);
    date.setUTCMonth(month);
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(anchorDay, last));
  }
  return date.toISOString();
}

// Reads a typed amount such as "7.60" as whole pence, with the demo's limits (£0.01 to £10,000).
function parseAmountToPence(value, { allowZero = false } = {}) {
  const string = String(value ?? '');
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(string)) throw httpError('Enter an amount with up to two decimal places.', 400);
  const pence = Math.round(Number(string) * 100);
  if (pence < (allowZero ? 0 : 1) || pence > 1000000) throw httpError('Amounts must be between £0.01 and £10,000.', 400);
  return pence;
}

module.exports = { nextDate, parseAmountToPence };
