const path = require('path');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '.env') });

const requiredCredentials = ['MERCHANT_ID', 'PUBLIC_KEY', 'PRIVATE_KEY'];
const missingCredentials = requiredCredentials.filter(name => !process.env[name]?.trim());
if (missingCredentials.length > 0) {
    throw new Error(`Missing Braintree credentials: ${missingCredentials.join(', ')}. Add them to .env before starting the server.`);
}

const app = require('./app');
const { billing } = require('./config/payment-runtime');
const { describeConsoleAccess, getServerHost, startRoutingDemo } = require('./routing-demo');

function start() {
    const port = process.env.PORT || 3000;
    // The demo listens on loopback unless HOST is set. The banner below says which
    // links work for whom, given HOST and ROUTING_DEMO_ALLOW_REMOTE.
    const host = getServerHost();

    const server = app.listen(port, host, error => {
        if (error) {
            console.error('Failed to start server:', error);
            process.exitCode = 1;
            return;
        }
        const access = describeConsoleAccess({ host, port: server.address().port });
        for (const line of access.lines) console.log(line);
        for (const warning of access.warnings) console.warn(warning);
        billing.tick().catch(() => console.error('Billing reconciliation will retry on the next interval.'));
        // Read-only merchant-account discovery for the console. It never blocks or
        // stops the storefront; until it finishes the console shows "gateway unavailable".
        startRoutingDemo();
    });
    const billingTimer = setInterval(() => billing.tick().catch(() => console.error('Billing reconciliation will retry on the next interval.')), 60000);
    billingTimer.unref();
    server.on('close', () => clearInterval(billingTimer));
}

try {
    start();
} catch (error) {
    console.error('Unable to start server:', error);
    process.exitCode = 1;
}
