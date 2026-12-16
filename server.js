// The single entry point (npm start): checks the Braintree credentials, listens for the storefront and the merchant console,
// and runs billing reconciliation on start-up and every minute.
const path = require('node:path');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '.env') });

const requiredCredentials = ['MERCHANT_ID', 'PUBLIC_KEY', 'PRIVATE_KEY'];
const missingCredentials = requiredCredentials.filter(name => !process.env[name]?.trim());
if (missingCredentials.length > 0) {
  throw new Error(`Missing Braintree credentials: ${missingCredentials.join(', ')}. Add them to .env before starting the server.`);
}

const app = require('./storefront/app');
const { describeConsoleAccess, getServerHost, startConsole } = require('./console');

const RECONCILE_RETRY_MESSAGE = 'Billing reconciliation will retry on the next interval.';
const RECONCILE_INTERVAL_MS = 60000;

function start() {
  const port = process.env.PORT || 3000;
  // The demo listens on loopback unless HOST is set (on Render: every interface).
  // The banner below says which links work for whom.
  const host = getServerHost();
  const billing = app.get('billing');

  const server = app.listen(port, host, error => {
    if (error) {
      console.error('Failed to start server:', error);
      process.exitCode = 1;
      return;
    }
    const access = describeConsoleAccess({ host, port: server.address().port });
    for (const line of access.lines) console.log(line);
    for (const warning of access.warnings) console.warn(warning);
    billing.tick().catch(() => console.error(RECONCILE_RETRY_MESSAGE));
    // Read-only merchant-account discovery for the console. It never blocks or
    // stops the storefront; until it finishes the console shows "gateway unavailable".
    startConsole();
  });
  const billingTimer = setInterval(() => billing.tick().catch(() => console.error(RECONCILE_RETRY_MESSAGE)), RECONCILE_INTERVAL_MS);
  billingTimer.unref();
  server.on('close', () => clearInterval(billingTimer));
}

try {
  start();
} catch (error) {
  console.error('Unable to start server:', error);
  process.exitCode = 1;
}
