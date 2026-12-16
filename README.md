# Merchant & Co. Braintree sales demo

A Braintree Sandbox demonstration for "Merchant & Co.", a sample mobile retailer that sells in GBP. The storefront carries the demo, and an account manager presents it to a merchant. A header customer switcher shows it as a guest, a first-time customer or a returning customer. The shopper storefront takes card, Apple Pay, Google Pay and PayPal payments through Braintree, with PayPal Pay Later messages and buttons where PayPal offers them, and pay by bank (iDEAL and Bancontact) where the Sandbox allows it. It shows Braintree features along the shopper's path: express checkout, Hosted Fields with 3D Secure, saved cards for a returning customer, and a **What's happening** drawer, opened from the storefront header, that lists each step of a payment. The merchant console is the back office. A **Merchant console** menu in the storefront header opens its pages in a new tab: Run a payment, Activity (capture, refund, void), Disputes and Reports, then Presenter, with the Readiness check and Routing rules. It also shows how a payment is routed to the right merchant account, with proof from Braintree.

Everything here runs against the Braintree Sandbox. No real money moves, and the demo is not a production integration.

For presenters, start with [docs/presenter-guide.md](docs/presenter-guide.md).

## Quick start

1. Install Node.js 22.22.2 or later (the `engines` field in `package.json`).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy the environment template and add your Sandbox credentials:
   ```bash
   cp .env.example .env
   ```
   Set `MERCHANT_ID`, `PUBLIC_KEY` and `PRIVATE_KEY` from your Braintree **Sandbox** Control Panel. The app will not start without them.
4. (Optional) Set `DEMO_PRESENTER_PASSCODE` in `.env` to edit the Routing rules at `/demo/routes`. The page shows a read-only routing map without it, and the passcode is needed only to change, save or restore the rules.
5. Start the app:
   ```bash
   npm start
   ```
6. Open the storefront at `http://localhost:3000/` on the same computer, with the default `HOST`. The start-up banner prints the merchant console link (`http://localhost:3000/demo/log`). The merchant console only answers on that computer. With `HOST=0.0.0.0` the banner lists the storefront for other devices and still gives the console link on this computer only. The storefront's header has a **Merchant console** menu that opens the console pages in a new tab, on that computer only. The hosted copy is different: see [Hosting on Render](#hosting-on-render).

## Hosting on Render

Render deploys the app from `main`. Set `MERCHANT_ID`, `PUBLIC_KEY` and `PRIVATE_KEY` (Sandbox) in the service's environment, and `DEMO_PRESENTER_PASSCODE` if presenters should be able to change the routing rules.

Render sets `RENDER=true` in every service. With it:

- the app listens on every interface (`0.0.0.0`) on the port Render gives it, unless `HOST` is set;
- the merchant console is open to anyone who can reach the site, and the storefront shows everyone the **Merchant console** menu. That covers payments, refunds, captures, disputes and **Reset demo**, all in the Braintree Sandbox. Changing the routing rules still needs the presenter passcode, and console writes sent from other websites are still refused.

Set `ROUTING_DEMO_PUBLIC_CONSOLE=false` to keep the console closed on the hosted site. `ROUTING_DEMO_PUBLIC_CONSOLE=true` opens it on any other host.

Without a persistent disk, Render's file system is temporary, so the console's activity log, the routing rules and the storefront's saved data start again after each deploy or restart.

## URL map

| URL | What it is |
| --- | --- |
| `http://localhost:3000/` | Shopper storefront (Merchant & Co.) |
| `http://localhost:3000/demo` | Redirects to **Activity** |
| `http://localhost:3000/demo/payments` | **Run a payment**: the runner, with presets, proof and presenter notes |
| `http://localhost:3000/demo/log` | **Activity**: the redacted local record of every payment and action made from the console |
| `http://localhost:3000/demo/disputes` | **Disputes**: dispute inbox, "Check for disputes now", "Send a sample notification" |
| `http://localhost:3000/demo/reports` | **Reports**: payments across every account (read-only) |
| `http://localhost:3000/demo/preflight` | **Readiness check** (includes **Reset demo**) |
| `http://localhost:3000/demo/routes` | **Routing rules**: a read-only map, with editing behind the presenter passcode |
| `http://localhost:3000/health` | Local liveness check (does not call Braintree) |

Port `3000` is the default (`PORT`). Storefront paths include `/devices`, `/cart`, `/checkout`, `/billing` and `/basic?type=subscription`.

## Project layout

- **`server.js`** is the single entry point (`npm start`). It loads `.env` from the repository root and starts the app.
- **`storefront/` (the shopper site).** `storefront/app.js` is the Express app. Its `routes/`, `views/`, `public/`, `services/`, `config/`, `nav.js` (the header tabs), `paths.js` and `test/` sit beside it, and its tests are in `storefront/test/`.
- **`console/` (the merchant console).** An Express sub-app mounted at `/demo`, `/api/demo` and `/health` by `storefront/app.js`. It has its own routes, views, public assets, library code, scripts and tests (`console/test/`). The module guide is in [console/README.md](console/README.md).
- **Shared code between the two apps.** The storefront reaches the console only through its entry module `console/index.js`: `storefront/services/storefront-quote.js` imports `convertGbpAmount` and `getDemoRate`, `storefront/routes/storefront-payment.js` imports `requireLocalConsole`, and the test `storefront/test/storefront-pay-by-bank.test.js` imports `convertGbpAmount`.
- **`data/`** holds the storefront catalogue (`devices.js`, `plans.js`) and `data/runtime/` (git-ignored local state: the payments database and sessions, and the console's data folder `data/runtime/routing-demo`).
- **Customer switcher.** `GET /api/storefront/persona` returns the current customer. `POST /api/storefront/persona` with `{ "mode": "guest" | "first-time" | "returning" }` switches to that customer. Both return `{ mode, name, email, signedIn, canSaveCard, savedMethods }`. An unknown mode gets `400`. The first switch to `returning` creates a Sandbox customer with a saved test card, once. Later switches reuse it. The personas are defined in `storefront/services/personas.js`.
- **`docs/`.** Presenter and reference documents (see below).

## Commands

| Command | What it does | Creates Sandbox objects? |
| --- | --- | --- |
| `npm start` | Starts the storefront and the console. Runs read-only merchant-account discovery in the background | No |
| `npm run dev` | As `npm start`, restarting on file changes (nodemon) | No |
| `npm test` | Runs the unit tests (`node --test`). They use fakes and do not call Braintree | No |
| `npm run demo:webhooks` | Starts the signed-webhook receiver for the console on `127.0.0.1:WEBHOOK_PORT` (default `3001`) | No. It receives and verifies notifications only |
| `npm run demo:smoke` | Drives the console in headless Chrome against fixture data and fake keys. Set `SMOKE_SCREENSHOT_DIR` to keep screenshots. Needs Chrome (or `CHROME_PATH`) | No |
| `npm run demo:verify` | Runs a routed sale for each selected route and checks the returned account, currency and instrument. Run it with card `--scenario` IDs, or it stops before any sale (PayPal needs a fresh browser approval) | **Yes.** Submits sales to the Sandbox |
| `npm run demo:verify:lifecycle` | Authorise, partial capture, settle, refund, void, decline and rejection checks on one currency | **Yes** |
| `npm run demo:verify:recurring` | Creates demo customers, vaults and recurring sales, and a subscription where a plan exists (cancelled afterwards) | **Yes** |

The verify commands do not delete what they create. Check the Sandbox Control Panel afterwards.

## Documentation

- [docs/presenter-guide.md](docs/presenter-guide.md): before the day, Sandbox prerequisites, rehearsal checklist, the customer switcher (guest, first-time and returning customer), the storefront journey (product, basket, checkout, confirmation), the bank check cards, the merchant console menu, pay by bank, the "What's happening" drawer (in the storefront header), the returning PayPal customer set-up and recovery tips.
- [docs/demo-scripts/10-minute-business-demo.md](docs/demo-scripts/10-minute-business-demo.md): timed script for a business audience, following the storefront journey and then the back office (times are estimates until a timed rehearsal).
- [docs/demo-scripts/15-minute-technical-demo.md](docs/demo-scripts/15-minute-technical-demo.md): timed script for a technical audience, following the storefront path and then the console's proof for a routed payment, the bank check, Activity, Reports and Disputes.
- [docs/webhooks-and-disputes.md](docs/webhooks-and-disputes.md): how disputes appear, and how to set up the webhook receiver and a tunnel.
- [docs/presenting-over-https.md](docs/presenting-over-https.md): Apple Pay and Google Pay over HTTPS, and the Sandbox setup they need.
- [docs/sandbox-test-data.md](docs/sandbox-test-data.md): test cards, trigger amounts and test values.
- [docs/extending.md](docs/extending.md): how the project is organised, and the files to edit for each common change (a console page, a payment preset, a merchant account currency, a storefront page, a payment method, a label, a console endpoint).
- [console/README.md](console/README.md): engineering reference for the merchant console.
