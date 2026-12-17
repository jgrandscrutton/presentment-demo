// The Braintree merchant account each currency charges to: GBP for the storefront, EUR for Pay by bank.
// Used by billing-service.js, which makes one lookup per billing service and gives it to checkout.js.
const { fail } = require('./common');

// GBP is the storefront account (MERCHANT_ACCOUNT_ID or the default account). Other currencies, such as EUR for local payment methods, use the first active account in that currency.
function createMerchantAccounts({ gateway }) {
  // Lookups are cached as promises, so concurrent requests share one Braintree call.
  const lookups = new Map();

  function listAccounts() {
    return new Promise((resolve, reject) => gateway.merchantAccount.all((error, found) => error ? reject(error) : resolve(found)));
  }

  async function findAccount(currency) {
    if (currency !== 'GBP') {
      const account = (await listAccounts()).find(item => item.currencyIsoCode === currency && (item.status || 'active') === 'active');
      if (!account) fail(`No active ${currency} Braintree merchant account is set up.`, 503);
      return account;
    }
    const account = process.env.MERCHANT_ACCOUNT_ID
      ? await gateway.merchantAccount.find(process.env.MERCHANT_ACCOUNT_ID)
      : (await listAccounts()).find(item => item.default);
    if (!account || account.currencyIsoCode !== 'GBP') fail('Set MERCHANT_ACCOUNT_ID in .env to a GBP Braintree merchant account.', 503);
    return account;
  }

  // A failed lookup is dropped from the cache, so the next call asks Braintree again.
  function merchantAccount(currency = 'GBP') {
    if (!lookups.has(currency)) lookups.set(currency, findAccount(currency).catch(error => { lookups.delete(currency); throw error; }));
    return lookups.get(currency);
  }

  return { merchantAccount };
}

module.exports = { createMerchantAccounts };
