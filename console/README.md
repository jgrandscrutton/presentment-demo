# Merchant console

Engineering reference for the people who maintain the merchant console. The console runs inside the presentment demo app and is served at `/demo`. It is a Braintree Sandbox demonstration only.

The original build records remain in the git history of branch `Braintree` (`docs/` on that branch).

## What the console demonstrates

One Braintree gateway holds several merchant accounts, in GBP, EUR and USD. The console shows how a payment is routed to the right account by currency and by a merchant-defined payment type (one-time or recurring). The browser states the business intent only; the server picks the merchant account, passes it explicitly to every Braintree call, and checks the account Braintree returns. Payments can be made by card (Hosted Fields, with 3D Secure 2 under the account's policy) or by PayPal through Braintree PayPal Checkout. The console also covers vaulting, merchant-managed recurring billing, Braintree Subscriptions, post-payment operations (capture, void, settle, refund), disputes, signed webhooks, a read-only pre-demo check, and a presenter-only routing editor. Every step is recorded in a redacted local event log.

## How it plugs into the host app

### Exports from `console/index.js`

| Export | Purpose |
| --- | --- |
| `createConsoleApp({ routers, catalogService, store, getAdditionalActivity, environment })` | Returns an Express sub-app with its own Handlebars engine, body parsers, static files, routes and error handling, guarded so console paths answer only local requests unless the console is public (see Host contract). `routers`, `catalogService` and `store` exist for tests. `getAdditionalActivity` can supply extra webhook rows to the console's activity feed (unused by the host today). |
| `startConsole({ environment, logger, migration, catalog })` | Start-up work. Imports earlier local state once (see Local state), then runs read-only merchant-account and plan discovery. Never throws: discovery outages and configuration errors (such as a non-Sandbox environment) leave a safe "gateway unavailable" state while the host keeps serving. |
| `getServerHost(environment)` | Returns `HOST` if set. Otherwise `0.0.0.0` on Render (`RENDER=true`), because Render only routes to a port bound on every interface, and `127.0.0.1` everywhere else. Throws if `HOST` is not a valid hostname or IP. |
| `buildHealthStatus(catalogService)` | Builds the `/health` body from the last discovery result. It does not call Braintree. |
| `CONSOLE_NAV` | The page registry (`pages.js`) in menu order. The storefront sets it as `consoleNav` on its app locals, so its Merchant console menu lists the same pages as the console header |
| `convertGbpAmount(amount, currency)` | Converts a GBP amount at the fixed demo rate (`lib/money/demo-fx.js`). The storefront's local payment quote uses it |
| `getDemoRate(currency)` | Returns the fixed demo rate details (`rate` and its metadata) for a currency. Throws for a currency with no configured rate. The storefront's local payment quote uses it |

Other exports (`configureRuntimeCatalog`, `describeConsoleAccess`, `isLoopbackHost`, `isLocalRequest`, `publicConsole`, `requireLocalConsole`, `migrateLegacyState`) are used by `server.js` and tests.

### Host contract

- `storefront/app.js` mounts the sub-app with `app.use(createConsoleApp())` straight after the request logger, before the storefront's body parsers, static files and session. Console requests are parsed, answered and error-handled inside the console and never create or reuse shopper sessions; everything else falls through to the storefront untouched.
- **Local-only console.** `/demo*`, `/api/demo*` and `/health` answer only requests made on the presenting computer: a loopback socket, a `localhost`/`127.0.0.1`/`[::1]` Host header, and no proxy or tunnel headers (`X-Forwarded-For`, `Forwarded`, `CF-Connecting-IP`, ...). Anything else gets `403` (`CONSOLE_LOCAL_ONLY` for APIs). Tunnels such as ngrok and cloudflared send those headers, so their requests are refused and the storefront can be tunnelled for Apple Pay over HTTPS. The check trusts what the client and any relay send: a relay that adds none of those headers and keeps a loopback Host (for example a proxy that rewrites the Host header to `localhost` and adds no forwarding headers, such as nginx with default settings) looks like this computer and is not refused. So present the console from `http://localhost` on the presenting computer, expose only the storefront port through a tunnel that sends those headers, and never tunnel the console's port or use a header-less relay.
  - With `ROUTING_DEMO_ALLOW_REMOTE=true`, the forwarding-header check is switched off and the Host name is checked instead. Devices on your network can use the console when they open it by IP address, or by this computer's name (`localhost`, the `HOST` value if it is a name, this computer's name, or that name followed by `.local`). Any other host name is refused with `403`, which blocks DNS rebinding from a web page. Use the flag only on a network you trust.
  - With `ROUTING_DEMO_PUBLIC_CONSOLE=true`, the console answers everyone, by any host name and through any proxy. It is on by default on Render (`RENDER=true`), where there is no presenting computer to fall back on; `ROUTING_DEMO_PUBLIC_CONSOLE=false` turns it off there too. Cross-site writes are still refused (next point), the routing rules still need the presenter passcode, and the presenter cookie is `Secure` when the proxy sends `X-Forwarded-Proto: https`. The decision lives in `config/console-access.js`.
- **Cross-site writes are refused.** Any request to `/demo*` or `/api/demo*` other than `GET`, `HEAD` or `OPTIONS` gets `403` (`CONSOLE_CROSS_SITE_REQUEST` for APIs) when the browser sends `Sec-Fetch-Site: cross-site`, or when its `Origin` (or `Referer`, if there is no `Origin`) names another host. `same-origin` and `none` pass whatever `Origin` says, so the route editor's own forms work. Requests that send neither header (scripts, tests) are not checked. Browsers that send no Fetch Metadata are checked by `Origin` alone, so `Origin: null` is refused there.
- **Clickjacking headers.** Every console response, refusals included, carries `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`, so no page can frame the console. `/demo/routes` also sends its own full Content-Security-Policy, which keeps `frame-ancestors 'none'`.
- `server.js` loads `.env` before requiring the app, listens on `getServerHost()` straight away, then runs `startConsole()` in the background so the storefront never waits for, or fails because of, console discovery.
- `server.js` also checks for `MERCHANT_ID`, `PUBLIC_KEY` and `PRIVATE_KEY` (the legacy names) and refuses to start without them, even when `BRAINTREE_*` names are set. See Configuration.
- `/health` is not a live check. It reports `braintreeConnectivity: "not_checked"` and the last discovery state.

### URLs

Pages (the labels below are the same in the top navigation and on each page):

| URL | Purpose |
| --- | --- |
| `/demo` | Redirects (302) to `/demo/log` (Activity). `/demo?preset=<id>` still redirects to `/demo/payments?preset=<id>` |
| `/demo/payments` | Runner ("Run a payment"): the four lead presets (home purchase, bank check, PayPal, recurring), then a collapsed "More payment types"; payment fields, routing and proof, "How this payment ran" (after a run), inspector, presenter notes (opened from the Presenter menu on every console page) |
| `/demo/log` | Activity: redacted event log with filters. The local reset ("Clear activity history") is on the Readiness check |
| `/demo/disputes` | Disputes: "Check for disputes now", "Send a sample notification" (a collapsed form with the "Send sample" button), dispute inbox (polls the activity feed every 5 seconds) |
| `/demo/reports` | Reports: read-only payment totals and settlement batches for "Last 24 hours" or "Last 7 days" |
| `/demo/preflight` | Readiness check: read-only status, "Refresh merchant account details", and "Reset demo" (`#reset-demo`) |
| `/demo/routes` | Routing rules: a read-only map of the account for each currency and payment type (shown without the passcode). The route editor, save and restore need the presenter passcode |
| `/health` | Local liveness and last discovery state |

Console API (all JSON, under `/api/demo`):

| Method and path | Purpose |
| --- | --- |
| `POST /api/demo/catalog/refresh` | Re-run read-only discovery |
| `POST /api/demo/route-preview` | Resolve a route and return the account, the reason and the decision trace in the response. The console does not show the trace. No Braintree call |
| `POST /api/demo/client-token` | Resolve the route, then create a client token for the resolved account |
| `POST /api/demo/payments/one-time` | Resolve again, run the sale, verify the returned account, currency and instrument |
| `GET /api/demo/transactions/:eventId/status` | Live status of an original transaction, looked up from the trusted event |
| `POST /api/demo/transactions/:eventId/actions/:action` | `capture`, `void`, `settle` (Sandbox only) or `refund` |
| `POST /api/demo/recurring/start` | Vault a card or PayPal account, then start Model A or Model B |
| `POST /api/demo/recurring/events/:eventId/next-cycle` | Model A next merchant-managed charge |
| `POST /api/demo/recurring/events/:eventId/one-time` | Charge the same vaulted customer through the one-time route |
| `GET /api/demo/recurring/subscriptions/:eventId` | Model B subscription status |
| `POST /api/demo/recurring/subscriptions/:eventId/cancel` | Cancel a Model B subscription |
| `GET /api/demo/webhooks/activity` | Webhook and dispute feed used by `/demo/disputes` and the log |

Other endpoints used by the pages:

- `GET /demo/payments`: the runner. Accepts `?preset=<scenario id>` to open with a preset selected.
- `GET /demo/log`: filters are query parameters. The log form sends `currency` and `account`. The route still reads `view` (default `payments`, which hides route-decision events) and `gateway` (default: the current gateway), but the form does not offer them. `POST /demo/log/reset` (JSON only) needs header `X-Demo-Reset-Confirmation: clear-local-demo-events` and body `scope: "local_event_store"`. The Readiness check's "Clear activity history" calls this endpoint.
- `GET /demo/reports`: query parameter `window` (`24h` or `7d`). Read-only. Per merchant account and currency, the totals show attempts, completed value, refunded, and net after refunds (completed minus refunded). Sales that are authorised but not yet captured are shown as "Awaiting capture". The settlement section lists Braintree's settlement batches for today (UTC). A sale settled today appears in the batch for the next settlement date, so it may not show yet.
- `POST /demo/disputes/check`: Disputes API check of up to 10 recent verified sales (one check at a time; a second request returns `409 DISPUTE_CHECK_IN_PROGRESS`).
- `POST /demo/disputes/sample-webhook`: body `kind` (`dispute_opened`, `dispute_won`, `dispute_lost`, `subscription_charged_successfully`, `subscription_charged_unsuccessfully`, `subscription_went_past_due`). Signed locally, recorded with `sample: true`, read-only. The Disputes page offers only the first three.
- `GET /demo/disputes/:eventId/status` and `POST /demo/disputes/:eventId/actions/:action`, where action is `accept`, `evidence` or `finalize`. Accept and finalize need explicit confirmation.
- `POST /demo/preflight/refresh`: read-only discovery of merchant accounts and plans.
- `GET /demo/routes` (200 whether or not a passcode is set: the read-only map, with the passcode form under it when signed out), `POST /demo/routes/login`, `/logout`, `/save`, `/restore`. Login and save/restore are CSRF-protected. Without `DEMO_PRESENTER_PASSCODE`, login answers 503 and the page says "Editing is switched off".

Unknown paths under `/demo` and `/api/demo` return 404. Other paths fall through to the host app.

### Webhook receiver (separate process)

`npm run demo:webhooks` runs `console/webhook-server.js`. It listens on `127.0.0.1` at `WEBHOOK_PORT` (default `3001`). It serves only `POST /api/webhooks/braintree`, which takes the form fields `bt_signature` and `bt_payload`. Signatures are checked with the SDK's `webhookNotification.parse`. Everything else returns 404. The activity feed, payment routes and demo pages are not mounted on this port.

Point the webhook tunnel at this port, not at the main app (`PORT`, default 3000): webhooks sent to the main app reach the storefront's receiver, not the console. A tunnel to the main app (for example for Apple Pay over HTTPS) keeps the console private when it sends forwarding headers, as ngrok and cloudflared do, because the console refuses those requests. A relay that sends none of them can still reach the console, so present the console from `http://localhost` and do not use header-less relays. Use an approved tunnel client that passes the operating system's signature checks. Configure the tunnel's `/api/webhooks/braintree` URL in the Sandbox Control Panel (gear menu, then API, then Webhooks), and enable the six supported kinds: dispute opened, won and lost, and the three subscription kinds. Operator steps are in [docs/webhooks-and-disputes.md](../docs/webhooks-and-disputes.md).

## Routing invariants and design rules

Each rule below is a design requirement. The test names are the ones that enforce it today.

| Rule | Enforced by |
| --- | --- |
| The browser never chooses or sends a merchant account ID. It sends intent (currency, payment type, scenario, method, amount). | `console/test/resolve-route.test.js` ("ignores a client-supplied merchant account ID"); `console/test/api-routing.test.js` |
| Every Braintree call that accepts `merchantAccountId` passes it explicitly, never relying on the gateway default. Refund passes it even for a full refund. | `console/test/braintree-vault.test.js` and `console/test/braintree-transactions.test.js` ("client-token generation rejects a missing merchant account before calling Braintree", "sale rejects a missing merchant account before calling Braintree", and the exact-ID tests) |
| The route is resolved before the client token is generated, and the token is generated for the resolved account. | `console/test/api-routing.test.js` ("client token generation uses the routed account for one-time and recurring checkout") |
| An unmatched route is an explicit error. There is no fallback to the default account. | `console/test/resolve-route.test.js` ("returns an explicit no-route decision for unsupported JPY without a default fallback"); `console/test/api-one-time-refusals.test.js` ("unsupported or missing routing intent fails before any gateway call") |
| Every merchant account ID is checked against the current discovered catalog immediately before each SDK call. Unknown, inactive or stale IDs never reach the SDK. | `console/test/braintree-client.test.js` ("unknown and inactive IDs are blocked before client-token or sale gateway calls", "an ID removed by refresh is stale and blocked before every gateway call") |
| After every transaction, the returned `merchantAccountId`, currency and payment instrument must match what was selected. A mismatch is a failure, not a success. | `console/test/api-one-time-refusals.test.js` ("a successful gateway response with the wrong merchant account fails route verification"); `console/test/braintree-result-summaries.test.js` (merchant-account verification) |
| Every payment method goes through Braintree. No direct PayPal REST, Orders, OAuth or server SDK paths. Every PayPal button is mediated by Braintree PayPal Checkout. | `console/test/source-invariants.test.js` ("runtime payment source contains no direct PPCP, PayPal REST, or OAuth integration", "every PayPal button is mediated by Braintree PayPal Checkout") |
| Payment method does not affect routing. The same intent resolves to the same account for Card and PayPal. | `console/test/payment-methods.test.js`; `console/test/resolve-route.test.js` |
| The USD one-time and recurring split (for example, two USD merchant accounts) is merchant policy, not a Braintree restriction. Either variant can carry either payment type. | `console/test/resolve-route.test.js` ("routes USD one-time payments to processor variant vmUSD by merchant policy"); `console/test/dynamic-catalog.test.js` |
| The policy can label and assign discovered accounts. It cannot create accounts or change currency, status or default flag. | `console/test/dynamic-catalog.test.js` ("merchant ID mismatch ignores the whole policy with a warning", "missing policy accounts warn and are ignored while valid entries still apply") |
| Discovery must find exactly one active default account. Otherwise discovery fails closed. | `console/test/dynamic-catalog.test.js` ("catalog validation rejects discovery with no default or multiple defaults", "an inactive default makes catalog refresh fail closed") |
| Refresh failure clears the previous catalog. There is no cached fallback. | `console/test/dynamic-catalog.test.js` ("refresh failure clears the previous catalog and never serves a cached fallback") |
| Card 3D Secure is enforced on the server from the selected account's policy, before any sale or vault mutation. | `console/test/source-invariants.test.js` ("server enforces account-owned 3D Secure policy before card mutations"); `console/test/api-three-d-secure.test.js` (required 3D Secure tests) |
| Sandbox only. Non-Sandbox configuration is rejected. | `console/test/dynamic-catalog.test.js` ("non-sandbox catalog configuration is rejected before discovery"); `console/test/console-storefront-coexistence.test.js` |
| Console routes are mounted before the general `/demo` and `/api/demo` routers. The webhook receiver is never mounted on the main app. | `console/test/mount-order.test.js` |
| Gateway-specific currencies appear only in dedicated configuration. Known account IDs do not appear in runtime code. | `console/test/source-invariants.test.js` (a source scan that fails on known account IDs in runtime code; "gateway-specific currencies live only in dedicated configuration") |

Other rules:

- Unit tests do not call Braintree. They use fakes, or dummy credentials for local webhook parsing.
- Errors from Braintree are shown in the UI. Routes and events never store credentials, client tokens, nonces, payment-method tokens, CAVV or ECI values, or raw webhook payloads.

## Configuration

Environment variables read by the console (`.env` at the repository root; `config.env` is no longer read):

| Variable | Default | Notes |
| --- | --- | --- |
| `BRAINTREE_MERCHANT_ID` or `MERCHANT_ID` | none | The console accepts either. Required. |
| `BRAINTREE_PUBLIC_KEY` or `PUBLIC_KEY` | none | Required. `BRAINTREE_*` is tried first. |
| `BRAINTREE_PRIVATE_KEY` or `PRIVATE_KEY` | none | Required. `BRAINTREE_*` is tried first. |
| `MERCHANT_ID`, `PUBLIC_KEY`, `PRIVATE_KEY` (legacy) | none | Still required by `server.js` before the app starts, so set these even if you use `BRAINTREE_*`. |
| `BRAINTREE_ENVIRONMENT` | unset | Optional. Read first. If it is unset, a lowercase `environment` line in `.env` is read instead, because older local files use it (`.env.example` says the same). If the value is anything other than `sandbox` (or `braintree.environment.sandbox`), the console enters its "gateway unavailable" state and makes no payment calls. The gateway is always Sandbox. |
| `HOST` | `127.0.0.1` (`0.0.0.0` on Render) | Must be a valid hostname or IP. `0.0.0.0` (or `::`) listens on every interface so the storefront can be shared on your network. Without `ROUTING_DEMO_ALLOW_REMOTE`, the console answers only at `http://localhost` on this computer, so a LAN IP or hostname does not let it work (start-up warns). With the flag, devices can open the console by IP address or by this computer's name. Only `/demo/routes` has a passcode and the other console pages have no sign-in, so keep the console on loopback unless `ROUTING_DEMO_ALLOW_REMOTE` is set. |
| `PORT` | `3000` | Main app port (set in `server.js`). |
| `ROUTING_DEMO_PUBLIC_CONSOLE` | unset (on, on Render) | `true` opens the console to anyone who can reach the site; `false` keeps it on the presenting computer, Render included. Any other value keeps the default. The routing rules still need `DEMO_PRESENTER_PASSCODE`. |
| `DEMO_PRESENTER_PASSCODE` | unset | Unset means the read-only routing map still shows on `/demo/routes`, but nobody can sign in to edit, save or restore: login answers 503 and the page says "Editing is switched off". After 5 failed sign-ins the form locks for 60 seconds. The sign-in form expires after 30 minutes. A signed-in cookie lasts up to 8 hours from sign-in; activity does not extend it. |
| `WEBHOOK_PORT` | `3001` | Integer from 1 to 65535. The receiver always binds to loopback. |
| `WEBHOOK_PUBLIC_URL` | unset | Display only, on `/demo/preflight`. Configuration is not reachability. |
| `ROUTING_DEMO_DATA_DIR` | `data/runtime/routing-demo` | Relative paths resolve from the repository root. |
| `CHROME_PATH` | unset | Used by `npm run demo:smoke`. If unset, the script checks common Chrome and Chromium paths on macOS and Linux. |

Outside the console, `SESSION_SECRET` is read by `storefront/app.js` for the storefront session.

Start-up banner (`describeConsoleAccess`), by `HOST`:

| `HOST` | What the banner lists | Warning |
| --- | --- | --- |
| `127.0.0.1` (default), `localhost`, `::1` | The merchant console (`/demo/log`) and the storefront at `http://localhost`. | None |
| `0.0.0.0` or `::` | The storefront at `http://localhost` (on this computer) and at each network address (for other devices). The console at `http://localhost/demo` only, or also at the network address with `ROUTING_DEMO_ALLOW_REMOTE=true`. | None |
| A LAN IP or hostname | The storefront only. The console is not listed, unless `ROUTING_DEMO_ALLOW_REMOTE=true`, which lists it too. | Without the flag, the console cannot be reached; set `HOST=0.0.0.0`. |

With `ROUTING_DEMO_ALLOW_REMOTE=true` the console is also listed at the network address, and the banner warns that devices on your network can use it when they open it by IP address or by this computer's name. Other names are refused.

With a public console the table above does not apply. The banner lists the storefront and the console at `RENDER_EXTERNAL_URL` (Render sets it), or at this host, and warns that the console is open to anyone who can reach the site.

The storefront's **Merchant console** header menu shows only to a viewer on this computer, or to everyone when the console is public. Anyone else (a tunnel or LAN visitor) sees no console menu. The **What's happening** button sits in the storefront header for every viewer.

Start-up validation: a non-Sandbox `BRAINTREE_ENVIRONMENT` leaves the console in its "gateway unavailable" state (it does not stop the process). Missing or bad Sandbox credentials are rejected by `server.js` before the app starts. Discovery failures leave the console unavailable, so presenters can still open diagnostics.

## Local state

All console state is under `data/runtime/routing-demo/` (or `ROUTING_DEMO_DATA_DIR`). `data/runtime/` is ignored by Git.

| File | Contents |
| --- | --- |
| `events.json` | The redacted, append-only evidence log. Written atomically with a cross-process lock. Cleared from `/demo/log` (local only). |
| `presenter-cookie.secret` | The per-install key that signs presenter sessions, created on first use with mode `0600`. To end every presenter session, stop the console, delete this file and start it again. |
| `routing-policies/<merchantId>.json` | The presenter's routing overlay. Written by `/demo/routes` atomically, mode `0600`. |
| `routing-policies/<merchantId>.presenter-baseline.json` | The overlay as it was before the first presenter edit. **Restore starting routing** (the button on `/demo/routes`) reapplies it. |

Earlier builds kept the policy (and its baseline) in `config/routing-policies/` at the repository root and the log in `data/runtime/events.json`. On the first start with this layout, whichever of those exist are copied into the data folder (never overwriting) and a `.legacy-state-imported` marker is written, so the import never repeats — a later **Restore starting routing** is not undone by a restart. The originals are left untouched. The old event log is copied only when `events.json` does not exist in the data folder yet. If the folder already has one, the old log is skipped, not merged, and the marker is still written, so the import is not retried.

Policy format: `console/config/routing-policies/example.json`. Keys under `accounts` are merchant account IDs. Each entry can set `label`, `paymentTypes` (`one_time`, `recurring`), `paymentMethods` (`card`, `paypal`) and `threeDSecurePolicy` (`required`, `optional`). Real policy files are ignored by Git (`.gitignore` ignores `*.json` except the example).

Overlay rules:

- A `merchantId` that does not match the connected gateway causes the whole file to be ignored, with a warning.
- An account not in discovery is ignored, with a warning.
- An inactive account gets no routes.
- Two active accounts claiming the same currency and payment type reject the whole overlay, and automatic assignment is used.
- Automatic assignment, per currency: a single active account takes both roles. Several accounts give the roles to the gateway default in that currency if it is one of them, otherwise to the alphabetically first account ID. The others show as "Available, not assigned".
- The default payment methods are `card` only. Other methods must be enabled explicitly.
- Default 3D Secure policy: `required` for EUR, `optional` for other currencies. An invalid value fails closed to `required` and produces a warning.

## Behaviour notes and Braintree quirks

These notes come from the build records and are reflected in the code.

Gateway and transactions:

- **Refund needs an explicit account.** The wrapper always passes `merchantAccountId`, even for a full refund, so no refund depends on the gateway default account. The action layer then checks the returned account and currency against the original event.
- **Settlement helper return shape.** The Sandbox settlement helper can return a Transaction directly or a Result-like wrapper, depending on the adapter. `settleTransaction` normalises both, keeps explicit failures, and rejects a success that has no transaction.
- **One reduced capture for cards.** The console uses a single `submitForSettlement` capture, which can be partial. It does not use Braintree's restricted multiple partial settlement feature. An uncaptured remainder cannot be captured later.
- **Expected outcomes.** Processor declines (`2001`) and gateway rejections (`5001`) are shown as demo observations when the actual outcome matches, with `paymentApproved: false`. They are never shown as approved payments.
- **Unknown IDs at client-token time.** The server checks `merchantAccountId` against the discovered catalog before it generates a client token or sends a sale, so an unknown, inactive or stale ID never reaches Braintree.
- **Ambiguous outcomes.** If a request may have reached Braintree but the response or audit write failed (`AUDIT_PERSISTENCE_FAILED`, `ROUTE_VERIFICATION_FAILED`, or `audit.persisted: false`), the UI says not to retry. Check the Control Panel first.
- **Control Panel links.** Built as `https://sandbox.braintreegateway.com/merchants/<merchantId>/transactions/<transactionId>` (and `/subscriptions/<id>`). The format is inferred from the Control Panel pattern. It is not a documented API contract.

Vault and recurring:

- **`transactionSource`.** Sent as a top-level sale field: `recurring_first` for the first merchant-managed charge, `recurring` for later ones. Only these values are accepted. Braintree's response does not echo it, so the inspector shows the value the server sent. Routing is proven by the returned merchant account and currency.
- **Card vault verification** runs on the resolved recurring account (`verificationMerchantAccountId`).
- **PayPal vault route proof is deferred.** The console does not record merchant-account proof when it vaults a PayPal account. The proof comes from the first billing transaction (`routeEvidence: deferred_to_billing`).
- **Same-vault one-time charge.** The one-time charge on a saved card or PayPal account is offered from the same vault. A PayPal charge needs fresh device data, so its button reads "Charge a one-time payment with this PayPal account".
- **Model B plans.** Plans are discovered with the SDK's plan-listing call. A plan is used only if its currency matches an active recurring route. If a currency has no compatible plan, the runner shows "No plan available" and the rest of the demo still works.
- **Model B schedule.** Braintree owns the billing schedule for a subscription. Model A is the console-driven alternative.

3D Secure:

- **Required routes** send `options.threeDSecure.required: true`. **Optional routes** omit the option, so Braintree keeps its default enforcement. The console never sends `required: false`.
- **Observed on 19 November 2026** (gateway checks with test nonces, authorisation only): a plain card nonce with `required: true` was rejected by the gateway (`gateway_rejected`, reason `three_d_secure`). A failed-authentication nonce with the option omitted was also rejected (`gateway_rejected`, reason `three_d_secure`, `authenticate_failed`, no liability shift). These checks do not cover the browser's issuer challenge.
- **Setup evidence is not transaction evidence.** A card nonce consumed by vault setup is labelled `evidenceScope: "vault_setup"`, with `transactionAuthenticated: false`.
- **Required vaulted one-time charges** need fresh authentication. Otherwise the API returns `THREE_D_SECURE_FRESH_AUTHENTICATION_REQUIRED` before any sale.
- **Required Model B** stops before vaulting with `THREE_D_SECURE_SUBSCRIPTION_REAUTH_REQUIRED`. Vaulting would consume the one-use nonce. Use Model A, or an optional-policy route.
- **Mismatched path.** If the presenter selects a failure path but the card in Hosted Fields is a successful test card (or the reverse), the browser stops before any payment request.

PayPal:

- **Successful PayPal payments need a fresh browser approval.** A static test nonce is not reliable on a Sandbox linked to PayPal. Processor code `2069` (`PayPal Blocking Duplicate Order IDs`) was seen when a static one-time nonce was replayed.
- **`demo:verify` refuses PayPal scenarios** unless `--allow-mocked-paypal` is passed, and then only with Braintree mocked PayPal testing.
- **PayPal JS.** The console uses the `paypal-checkout` component from Braintree JavaScript v3, not the v6 PayPal client.
- **Buttons.** The runner renders one PayPal button per funding source: PayPal always, and Pay Later on one-time checkout when `isEligible()` is true. It never renders the default stack, so no SEPA or card buttons. Every callback is shared by both buttons, and teardown removes both.
- **SDK options.** One-time checkout loads `components: 'buttons,messages'` with `enable-funding: paylater`. Saved PayPal (Vault) loads neither. `buyer-country: GB` is sent in either flow only when `sandboxBuyerCountry()` in `presentation/payments.js` passes the Sandbox check. That is a configuration check, not a live Braintree check, and PayPal says not to send the parameter in production.
- **Messages.** The Pay Later message sits under the buttons on one-time checkout, with the entered amount. It is redrawn when the amount changes, and stays hidden when PayPal renders nothing.
- **Outcomes.** One-time PayPal offers Approved, Declined by PayPal and Rejected by Braintree, with the same trigger amounts as cards. Saved PayPal is approved only. Braintree's Sandbox behaviour for PayPal declines and rejections is not confirmed (see `.claude/handoff/braintree-research.md`).

Amounts and currency:

- **Successful demo amounts** are `0.01` to `1999.99` for two-decimal currencies, and `1` to `1999` (whole numbers only) for zero-decimal currencies. Decimals are rejected for zero-decimal currencies.
- **Preset prices** are converted from GBP base prices of 10.00 to 17.99 at fixed demo rates in `console/lib/money/demo-fx.js`. The UI labels them as demo rates, not live FX quotes. Conversion is rounded once, half up, to the currency's precision.
- **Sandbox triggers** (`2001`, `5001`) are fixed values, outside the normal successful range. They are not converted.
- **Verifier amounts** stay in a narrow band (`1.01` to `9.99`, or `101` to `999`) to avoid Braintree's dispute trigger values.

Disputes:

- **Dispute preset** uses Sandbox card `4023 8984 9398 8028`. The card is submitted without 3D Secure, so the preset is offered only for a currency whose one-time route is optional. The console checks the default account's currency first, then the others.
- **Evidence** is capped at 4,000 characters and sent to Braintree once. It is not returned, logged or stored. **Finalise evidence** is enabled only after text evidence has been submitted in the browser session, so it is not offered on an untouched dispute.
- **Samples** are signed locally, never actionable, shown in the store's home currency, and counted apart from real disputes in the inbox's count line.
- **Accept and finalise** need explicit confirmation. Completed or ambiguous actions are not replayable from the UI.
- **Inbox limits.** The dispute projection shows at most 50 rows. The page polls the activity feed every 5 seconds. Live dispute status is cached in the browser for 30 seconds (`LIVE_STATUS_TTL_MS`). There is no server-side cache.

Presentation and log:

- **Storefront sales are not recorded.** The storefront does not call this console, so its sales are not written to the event log. They do not appear in Activity or in the Disputes check for recent sales. They do appear in Reports, which reads Braintree's search.
- **Local reset** clears `events.json` only. It makes no Braintree call and changes no gateway object.
- **Restore starting routing** (`/demo/routes`, passcode, with the confirmation checkbox) reapplies the local baseline. It does not create or delete any Braintree object.
- **Saved-card charges are read-only in Activity.** A one-off or later-cycle charge on a saved card is linked to its recurring payment, so Activity cannot void or refund it. Its row names the Sandbox Control Panel and links to it. Capture, settle, refund and void rows show 3D Secure as "Not run on this charge", because they run no bank check of their own.
- **Log filters.** The log shows the connected gateway by default. Events from before `gatewayMerchantId` was recorded remain readable as legacy or historical records.

## Known limitations and outstanding live checks

Live checks that are still open, or only partly covered (from the build records and the last Sandbox rehearsal):

- **Live webhook callback.** The receiver has been checked locally with SDK-generated sample notifications and a loopback form post. A public HTTPS callback from Braintree has not been rehearsed. The tunnel client was not approved on the build machine.
- **Dispute live review.** Accept, evidence and finalise were run against live Sandbox disputes in the last rehearsal. Samples cannot be checked against Braintree, by design.
- **Linked PayPal payment.** A successful payment needs a fresh browser approval with a Sandbox buyer. Static nonces are not a substitute.
- **Live 3D Secure challenge.** A challenge (test card `4000 0000 0000 2503`) and a failed check (`2925`) were run in the Sandbox in the last rehearsal. The EUR bank check path, and liability-shift outcomes on EUR routes, have not been confirmed live.
- **Second gateway.** Portability across gateways has been tested with fakes only.
- **Presenter rehearsal.** Run the full checklist against the intended Sandbox before any external demo. Include a fresh discovery refresh from `/demo/preflight`, the Card and PayPal routes, the 3D Secure paths, the dispute and webhook steps, and a restore of the route baseline.

Known scope limits:

- **Reset is local only.** It does not cancel subscriptions, delete customers or payment methods, or change any Braintree object.
- **The passcode is a local safeguard**, not production authentication. There are no user accounts.
- **Browser smoke coverage is partial.** `npm run demo:smoke` covers the presenter workflow with fixture data. It does not cover Hosted Fields, tokenisation, payments, 3D Secure, PayPal, vaulting or subscriptions.
- **`/health` returns `gatewayMerchantId`.** It is loopback by default. Keep `HOST` on loopback unless the network is trusted.
- **The console is for Sandbox only.** Production gateways are out of scope.

## Commands

| Command | What it does | Creates Sandbox objects? |
| --- | --- | --- |
| `npm test` | Runs `node --test` on the unit tests (fakes, no Braintree calls) | No |
| `npm start` | Starts the app. Runs read-only discovery before listening | No |
| `npm run demo:webhooks` | Starts the webhook-only receiver on `127.0.0.1:WEBHOOK_PORT` | No (receives and verifies notifications only) |
| `npm run demo:verify` | Runs a routed sale for each selected route, then checks the returned account, currency and instrument. Selection: `--scenario <id>` (repeatable). `--allow-mocked-paypal` allows PayPal test nonces. With no `--scenario`, PayPal scenarios are selected and the run stops before any mutation unless that flag is set. So run it with card `--scenario` IDs, for example `verify-routing-gbp-one-time-card`, or it stops by design. | **Yes.** Submits sales for settlement |
| `npm run demo:verify:lifecycle` | On one currency, the first one-time route found, starting with the default account's currency: authorise, partial capture, Sandbox settle, partial refund; authorise and void; processor decline (`2001`); gateway rejection (`5001`) | **Yes** |
| `npm run demo:verify:recurring` | Creates demo customers and verified vaults, Model A sales (`recurring_first`, `recurring`), the same-vault one-time comparison, and a Model B subscription where a plan exists (cancelled afterwards) | **Yes** |
| `npm run demo:smoke` | Starts a loopback server with fixture data and an isolated Chrome profile, then drives it over the Chrome DevTools Protocol. Blocks the Braintree JS CDN and fails if any mutation router is called | No. Needs Chrome or `CHROME_PATH` |

Read-only calls (start-up discovery, `POST /api/demo/catalog/refresh`, `POST /demo/preflight/refresh`) list merchant accounts and plans. They create nothing.

The verifier scripts do not delete the objects they create. Those objects remain in the Sandbox Control Panel.

## Braintree documentation references

All links are to Braintree's developer documentation on PayPal Developer, plus the PayPal SDK configuration page.

### Client SDK, Hosted Fields and client tokens

- [Client SDK setup, JavaScript v3](https://developer.paypal.com/braintree/docs/guides/client-sdk/setup/javascript/v3/)
- [Hosted Fields overview, JavaScript v3](https://developer.paypal.com/braintree/docs/guides/hosted-fields/overview/javascript/v3/)
- [Hosted Fields setup and integration, JavaScript v3](https://developer.paypal.com/braintree/docs/guides/hosted-fields/setup-and-integration/javascript/v3/)
- [Generate a client token, Node.js](https://developer.paypal.com/braintree/docs/reference/request/client-token/generate/node/)
- [Find a payment-method nonce, Node.js](https://developer.paypal.com/braintree/docs/reference/request/payment-method-nonce/find/node)
- [Braintree Auth reference, Node.js](https://developer.paypal.com/braintree/docs/guides/braintree-auth/reference/node/)

### Merchant accounts, plans and currencies

- [List all merchant accounts, Node.js](https://developer.paypal.com/braintree/docs/reference/request/merchant-account/all/node/)
- [Merchant account response, Node.js](https://developer.paypal.com/braintree/docs/reference/response/merchant-account/node/)
- [Braintree Auth multi-currency, Node.js](https://developer.paypal.com/braintree/docs/guides/braintree-auth/multi-currency/node/)
- [Supported currencies](https://developer.paypal.com/braintree/docs/reference/general/currencies)
- [List subscription plans, Node.js](https://developer.paypal.com/braintree/docs/reference/request/plan/all/node/)
- [Plan response, Node.js](https://developer.paypal.com/braintree/docs/reference/response/plan/node/)

### Transactions and post-payment operations

- [Create a transaction with `transaction.sale`, Node.js](https://developer.paypal.com/braintree/docs/reference/request/transaction/sale/node/)
- [Transaction response, Node.js](https://developer.paypal.com/braintree/docs/reference/response/transaction/node)
- [Submit for settlement, Node.js](https://developer.paypal.com/braintree/docs/reference/request/transaction/submit-for-settlement/node/)
- [Restricted multiple partial settlement, Node.js](https://developer.paypal.com/braintree/docs/reference/request/transaction/submit-for-partial-settlement/node/)
- [Transaction lookup, Node.js](https://developer.paypal.com/braintree/docs/reference/request/transaction/find/node/)
- [Void, Node.js](https://developer.paypal.com/braintree/docs/reference/request/transaction/void/node/)
- [Refund, including explicit merchant account ID, Node.js](https://developer.paypal.com/braintree/docs/reference/request/transaction/refund/node/)
- [Transaction statuses](https://developer.paypal.com/braintree/docs/reference/general/statuses/)
- [Authorisation processor responses](https://developer.paypal.com/braintree/docs/reference/general/processor-responses/authorization-responses)

### Vault, customers and recurring billing

- [Create a customer and verify a vaulted card, Node.js](https://developer.paypal.com/braintree/docs/reference/request/customer/create/node/)
- [Create a payment method with card-verification options, Node.js](https://developer.paypal.com/braintree/docs/reference/request/payment-method/create/node/)
- [Credit card response](https://developer.paypal.com/braintree/docs/reference/response/credit-card/node)
- [Credit card verification response, Node.js](https://developer.paypal.com/braintree/docs/reference/response/credit-card-verification/node/)
- [Create a subscription, Node.js](https://developer.paypal.com/braintree/docs/reference/request/subscription/create/node/)
- [Find a subscription, Node.js](https://developer.paypal.com/braintree/docs/reference/request/subscription/find/node)
- [Cancel a subscription, Node.js](https://developer.paypal.com/braintree/docs/reference/request/subscription/cancel/node/)
- [Subscription response, Node.js](https://developer.paypal.com/braintree/docs/reference/response/subscription/node)

### PayPal

- [PayPal Checkout with Braintree, JavaScript v3](https://developer.paypal.com/braintree/docs/guides/paypal/client-side/javascript/v3)
- [Vault PayPal with Braintree, JavaScript v3](https://developer.paypal.com/braintree/docs/guides/paypal/vault/javascript/v3/)
- [PayPal testing and linked-Sandbox limitations, JavaScript v3](https://developer.paypal.com/braintree/docs/guides/paypal/testing-go-live/javascript/v3/)
- [PayPal SDK script configuration and `data-namespace`](https://developer.paypal.com/sdk/js/configuration/)

### 3D Secure

- [3D Secure, JavaScript v3 step-by-step integration](https://developer.paypal.com/braintree/docs/guides/3d-secure/step-by-step-integration/javascript/v3/)
- [Apply 3D Secure to transactions and verifications, Node.js](https://developer.paypal.com/braintree/docs/guides/3d-secure/applying-3ds-to-transactions-and-verifications/node/)
- [3D Secure testing, Node.js](https://developer.paypal.com/braintree/docs/guides/3d-secure/testing/node/)
- [Braintree Web `ThreeDSecure` API](https://braintree.github.io/braintree-web/current/ThreeDSecure.html)

### Webhooks and disputes

- [Parse webhook notifications, Node.js](https://developer.paypal.com/braintree/docs/guides/webhooks/parse/node/)
- [Test webhook notifications, Node.js](https://developer.paypal.com/braintree/docs/guides/webhooks/testing-go-live/node/)
- [Create webhooks, Node.js](https://developer.paypal.com/braintree/docs/guides/webhooks/create/node/)
- [Dispute webhook reference, Node.js](https://developer.paypal.com/braintree/docs/reference/general/webhooks/dispute/node)
- [Subscription webhook reference, Node.js](https://developer.paypal.com/braintree/docs/reference/general/webhooks/subscription/node/)
- [Dispute response, Node.js](https://developer.paypal.com/braintree/docs/reference/response/dispute/node/)
- [Find a dispute, Node.js](https://developer.paypal.com/braintree/docs/reference/request/dispute/find/node/)
- [Accept a dispute, Node.js](https://developer.paypal.com/braintree/docs/reference/request/dispute/accept/node/)
- [Add text evidence, Node.js](https://developer.paypal.com/braintree/docs/reference/request/dispute/add-text-evidence/node/)
- [Finalise a dispute, Node.js](https://developer.paypal.com/braintree/docs/reference/request/dispute/finalize/node/)
- [Dispute testing and go-live, Node.js](https://developer.paypal.com/braintree/docs/guides/disputes/testing-go-live/node/)

### Testing

- [Testing and Go Live, Node.js](https://developer.paypal.com/braintree/docs/reference/general/testing/node/) (sandbox test nonces and trigger amounts)

## Code map

Two folders are called `scripts`. `console/scripts/` holds Node command-line tools. `console/public/scripts/` holds browser JavaScript, served at `/scripts/`.

Files are listed with `find console -name '*.js' -not -path '*/test/*'`. Tests live in `console/test/`. Only key modules are described; the file names are the best guide to the rest. For the common changes (a page, a preset, a currency, an endpoint), follow [docs/extending.md](../docs/extending.md).

### Entry points and configuration

| File | Responsibility |
| --- | --- |
| `index.js` | Entry point: re-exports the console's public functions for the host, its tests and `server.js` |
| `pages.js` | The page registry: each page's key, path, label and menu group. The header's menus and the storefront's Merchant console menu both render it. Mounting stays in `app.js` |
| `app.js` | The Express sub-app: mounts the routers in order, health check, error handlers |
| `access.js` | Who may use the console (local, network or public) and the guards for local-only and cross-site writes |
| `responses.js` | Branded error pages for browsers; JSON or text bodies for API clients |
| `host.js` | Where the console listens (`getServerHost`) and the start-up banner (`describeConsoleAccess`) |
| `startup.js` | Legacy-state import, merchant-account discovery and `startConsole` |
| `presentation/*.js` | One view model per page (`activity.js`, `reports.js`, `payments.js`, `readiness.js`, `route-mapping.js`) and the wording they share (`format.js`, `activity-rows.js`, `narration.js`, `story.js`) |
| `webhook-server.js` | The separate signed-webhook receiver (`npm run demo:webhooks`), loopback only, `POST /api/webhooks/braintree` |
| `env.js` | Reads the merchant ID (`BRAINTREE_MERCHANT_ID` before `MERCHANT_ID`) |
| `paths.js` | Data folder (`ROUTING_DEMO_DATA_DIR`), events file, routing-policy folders |
| `view-engine.js` | Handlebars setup shared by the console and its tests |
| `config/routing-policies/example.json` | The policy format, with example accounts (real policies are git-ignored) |

### Routes (`routes/`)

| File | Responsibility |
| --- | --- |
| `payments.js` | The runner (`/demo/payments`), including preset badges and the `?preset=` deep link. `/demo` itself only redirects (see `routes/payments.js`) |
| `api.js` | `/api/demo`: catalog refresh, route preview, client token, one-time payment |
| `transactions-api.js` | `/api/demo/transactions`: live status, capture, void, settle (Sandbox), refund |
| `recurring-api.js` | `/api/demo/recurring`: start a vault, next cycle, one-time from vault, subscription status and cancel |
| `webhooks-api.js` | Signed-notification handling and the webhook activity feed, shared by the receiver and the console |
| `activity.js` | `/demo/log`: activity page, filters, redaction for display, local reset |
| `disputes.js` | `/demo/disputes`: Disputes API check, sample notifications, status and dispute actions |
| `reports.js` | `/demo/reports`: read-only totals and settlement batches for a time window |
| `readiness.js` | `/demo/preflight`: read-only readiness page and its refresh |
| `routing-rules.js` | `/demo/routes`: the router, with its route list and the guards it applies |
| `routing-rules-session.js` | Presenter cookie, passcode sign-in with its failed-attempt lock, and sign-out for `/demo/routes` |
| `presenter-session.js` | Routing rules sign-in: passcode, sealed cookie, CSRF token, lockout |
| `routing-rules-pages.js` | Signed-out map and sign-in, signed-in editor, and the sign-in and CSRF guards for `/demo/routes` |
| `routing-rules-changes.js` | Reads the submitted routes, and the save and restore actions for `/demo/routes` |

### Pages (route, view, browser script, stylesheet, tests)

Each page follows one name: `routes/payments.js` renders `views/payments.hbs`, and its tests are `test/payments*.test.js`. The table shows where each page's files are.

| Page (URL) | Route file | View | Browser script | Stylesheet | Tests |
| --- | --- | --- | --- | --- | --- |
| Payments (`/demo`, `/demo/payments`) | `routes/payments.js` | `views/payments.hbs` | `public/scripts/payments/*.js` (the card path is `payments/card.js`) | `public/css/console/payments.css` | `payments.test.js`, `payments-client-*.test.js` |
| Activity (`/demo/log`) | `routes/activity.js` | `views/activity.hbs` | `public/scripts/activity.js` | `public/css/console/activity.css` | `activity.test.js`, `activity-client.test.js`, `activity-presentation-*.test.js` (filters, rows, follow-ups, bank check) |
| Disputes (`/demo/disputes`) | `routes/disputes.js` | `views/disputes.hbs` | `public/scripts/disputes/*.js` | `public/css/console/disputes.css` | `disputes-page.test.js`, `disputes-actions.test.js`, `disputes-action-safety.test.js`, `disputes-client.test.js`, `disputes-client-actions.test.js`, `disputes-client-tools.test.js`, `dispute-discovery.test.js` |
| Readiness (`/demo/preflight`) | `routes/readiness.js` | `views/readiness.hbs` | `public/scripts/readiness-reset.js` | `public/css/console/readiness.css` | `readiness.test.js`, `readiness-reset.test.js`, `presenter-tools.test.js` |
| Routing rules (`/demo/routes`) | `routes/routing-rules.js` | `views/routing-rules.hbs` | none | `public/css/console/routing-rules.css` | `routing-rules.test.js`, `routing-rules-session.test.js`, `routing-rules-changes.test.js` |
| Reports (`/demo/reports`) | `routes/reports.js` | `views/reports.hbs` | none | `public/css/console/reports.css` | `reports.test.js` |

New code should use the page name for routes, views, scripts, stylesheets and tests.

The console shell has its own tests: `console-header.test.js`, `console-presenter-notes.test.js`, `console-storefront-link.test.js`, `console-app-pages.test.js` (the `/demo` redirects and error pages), `console-head-and-styles.test.js` and `console-business-only.test.js`. Shared fixtures and harnesses live in `test/support/`. `node --test` counts each support file as one passing test, so the total rises when one is added.

### Presentation (`presentation/`)

| File | Responsibility |
| --- | --- |
| `story.js` | Exports `ALSO_AVAILABLE`: the products this demo does not show live, with their status. The presenter notes panel, which every console page opens from the Presenter menu, uses it |
| `narration.js` | "How this payment ran": a pure function that turns a returned payment result and its route into `narration.steps` (`key`, `kind`, `business`), with plain copy and no raw IDs, codes or JSON. Attached to the one-time and recurring first-payment responses only |

### Library (`lib/`)

| Folder or file | Responsibility |
| --- | --- |
| `braintree/gateway.js` | The Braintree SDK wrapper: sales, client tokens, vault, subscriptions, disputes, reporting. Passes `merchantAccountId` on every call that accepts it |
| `braintree/config.js`, `client.js` | Sandbox configuration and the client used by the rest of the library |
| `braintree/discover-merchant-accounts.js`, `discover-plans.js` | Read-only discovery of merchant accounts and subscription plans |
| `braintree/summaries.js`, `reporting.js`, `response-shapes.js` | Keep only the fields the console needs from Braintree responses |
| `braintree/webhooks.js` | Builds sample notifications locally with the SDK (no network call) |
| `braintree/transactions.js`, `transaction-lifecycle.js`, `vault.js`, `subscriptions.js`, `disputes.js` | Wrappers for each Braintree operation (`transactions.js` is the sale; `transaction-lifecycle.js` is lookup, capture, void, settlement and refund) |
| `braintree/result.js` | The facade the rest of the app imports Braintree summaries and verifications from |
| `braintree/dashboard-links.js` | Sandbox dashboard links for transactions and subscriptions |
| `braintree/validation.js`, `errors.js`, `ownership.js`, `route-proof.js` | Input checks before a Braintree call; its error classes; rejection of responses that belong to another merchant account; proof that a response came through the selected account |
| `catalog/copies.js`, `catalog/errors.js` | Frozen copies of catalog state; the catalog error classes |
| `catalog/service.js`, `catalog-queries.js`, `runtime.js`, `build-catalog.js` | The merchant-account catalog: discovery and refresh (`service.js`), the read-only lookups over the stored snapshot (`catalog-queries.js`), the stored snapshot (`runtime.js`), and building it from Braintree's response (`build-catalog.js` is the entry; `account-roles.js` gives each account its payment roles and reasons). Refresh failure clears the catalog |
| `catalog/policy.js`, `policy-writer.js`, `validate-catalog.js` | The routing overlay: reading, writing (with the presenter baseline) and validating it. `policy-writer.js` is the entry for save and restore; `policy-build.js`, `policy-overlay.js`, `prepare-policy.js`, `policy-refresh-check.js`, `policy-files.js` and `policy-update-error.js` hold the parts it uses |
| `routing/resolve-route.js` | Turns currency and payment type into one merchant account, with a plain-English reason and a decision trace. No default fallback |
| `demo/scenarios.js` | Builds the runner's presets from the catalog, including the trigger-amount and dispute presets |
| `payments/one-time-payment.js` | The one-time payment flow: route, sale, verify the returned account, currency and instrument |
| `payments/nonce.js`, `payment-method-rules.js`, `payment-types.js`, `route-requests.js`, `device-data.js` | Nonce inspection and payment-method proof; route-preview requests; device-data sanity checks |
| `payments/one-time-observation.js` | Maps a sale result to the outcome label shown to the presenter |
| `payment-methods.js` | Known payment methods. Only card and PayPal are implemented in the runner |
| `three-d-secure.js`, `three-d-secure-evidence.js` | Bank check policy and labelled evidence scopes |
| `recurring/start.js`, `billing.js`, `actions.js`, `authority.js` | Recurring billing: `start.js` is the start entry (3D Secure gate and vault call); `start-input.js`, `start-vault.js`, `start-first-cycle.js` and `start-subscription.js` hold its steps. Also merchant-managed cycles, subscription reads and cancel, and the trusted-root checks |
| `transactions/lifecycle.js`, `authority.js` | Post-payment actions: live lookup and trusted context. The action amounts are in `money/transaction-amounts.js` |
| `disputes/presets.js` | The dispute-related parts of the demo presets, for the Disputes page |
| `disputes/service.js`, `discovery.js`, `authority.js`, `summary.js` | The dispute activity rows, the status read and the sample notification; `actions.js` (dispute actions) and `check.js` (the Disputes API check, up to 10 recent sales) are its parts; `discovery.js` holds the stored dispute rows; `authority.js` decides whether an action is allowed |
| `webhooks/events.js` | Summarises signed notifications; marks samples and "actionable" disputes |
| `events/store.js` | The local evidence log (`events.json`), written atomically with a cross-process lock |
| `audit/route.js`, `audit/recurring.js`, `audit/record-audit.js` | Writes the route and vault evidence events; `record-audit.js` logs a failed local write without hiding the gateway result |
| `inspector/redact.js` | Removes credentials, tokens, nonces and similar values before anything is stored or shown |
| `money/currency.js`, `demo-fx.js`, `sandbox-amounts.js`, `transaction-amounts.js` | Currency precision, demo FX (illustrative, never live), Sandbox trigger amounts and action amounts |
| `http.js`, `values.js`, `root-events.js`, `intent.js`, `verification.js`, `catalog-access.js` | Shared helpers: problem responses, input cleaning, trusted event roots, scenario IDs, gateway messages, catalog access |

### Browser scripts (`public/scripts/`)

Served at `/scripts/...`. The file names are part of those URLs, so renaming a file changes its URL. See the page map above for which page loads which file.

| File | Responsibility |
| --- | --- |
| `payments/card.js` | The runner's card path: Data Collector, Hosted Fields, 3D Secure set-up and verification, and the card payment |
| `payments/state.js` | Creates `window.MerchantDemo.paymentRunner`: the elements, labels, constants, the one state object and the status writers the other runner scripts share |
| `payments/presets.js`, `catalog.js`, `form-controls.js`, `payment-method.js` | The preset picker, the merchant-account catalog and its reload, the form controls (currency, amount, recurring model), and the card/PayPal chooser |
| `payments/bank-check.js`, `route-preview.js`, `paypal.js`, `payment-setup.js` | The 3D Secure presentation, the route check, the PayPal set-up, and the queued set-up of card and PayPal components |
| `payments/payment-attempt.js`, `payment-result.js`, `result-proof.js`, `recurring.js` | Payment validation and submission, the one-time result, the proof panel, and the recurring start and its follow-up actions |
| `payments/start.js` | Start-up wiring: adds the page's event listeners, then makes the first calls. Loaded last |
| `payments/narration.js` | The runner's narration steps (reset and render), exposed as `window.MerchantDemo.narration` |
| `payments/expected-returned.js` | The expected-and-returned table (account labels, bank-check label, rows), exposed as `window.MerchantDemo.expectedReturned` |
| `payments/card-copy.js` | The card-number copy buttons on the runner |
| `activity.js` | The activity page: operation buttons and confirmations |
| `disputes/start.js` | The disputes page start-up: the element guard, wiring, first refresh, then polling. Loaded last |
| `disputes/core.js` | Creates `window.DisputesPage`, the one namespace the other disputes scripts share (elements, labels, request helper, shared state) |
| `disputes/format.js`, `status.js`, `card.js` | Pure formatting helpers; the status badges and panel status; the dispute card markup |
| `disputes/card-state.js`, `actions.js`, `cards-sync.js` | Per-card state and button rules; the dispute actions and their live status; reconciling the list and keeping focus and drafts |
| `disputes/inbox.js`, `tools.js` | Polling the inbox; the Disputes API check and the sample-notification form |
| `readiness-reset.js` | The Readiness check's "Clear activity history" control |
| `console/common.js` | Shared code for the console: `requestJson` and `setStatusText` for every page, header disclosures, presenter notes panel, console tab name, and the way back to the storefront. The storefront does not load it |
| `console/labels.js` | Shared wording for the console pages (`MerchantLabels`): status and outcome labels, `sentenceCase`, transaction source and regulation labels |

The runner's scripts load in this order (see `views/payments.hbs`): `console/common.js`, `console/labels.js`, `payments/narration.js`, `payments/expected-returned.js`, `payments/card-copy.js`, the `payments/` files from `state.js` to `recurring.js`, `payments/card.js`, then `payments/start.js` last. The disputes scripts load in the order listed in `views/disputes.hbs`, with `disputes/start.js` last.

### Node command-line tools (`scripts/`)

`webhook-server.js` sits at the console root only because `npm run demo:webhooks` points there. The verification tools in `scripts/` load the repository `.env` and create Sandbox objects.


| File | Responsibility |
| --- | --- |
| `verify-routing.js` | `npm run demo:verify`. Routed sales per route, with checks. Creates Sandbox objects |
| `verify-lifecycle.js` | `npm run demo:verify:lifecycle`. Authorise, capture, settle, refund, void, decline and rejection. Creates Sandbox objects |
| `verify-recurring.js` | `npm run demo:verify:recurring`. Customers, vaults, recurring sales and a subscription. Creates Sandbox objects |
| `sandbox-verifier-common.js` | Shared set-up for the three verifiers: runtime catalogue discovery, redaction of secrets from output, and table printing. Not run directly |
| `smoke-browser.js` | `npm run demo:smoke`. Headless Chrome against fixture data, with fake keys and a blocked Braintree CDN |
| `smoke/` | Helper modules for `smoke-browser.js`: fixture app (`fixtures.js`), headless Chrome launch and teardown (`chrome.js`), DevTools driver (`devtools.js`), layout audits and screenshots (`audits.js`). Not run directly |
