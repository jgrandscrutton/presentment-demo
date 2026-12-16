# Extending the demo

This guide is for developers. It shows where things live and the exact files to
edit for the common changes. The presenter's view is in
[presenter-guide.md](presenter-guide.md). The console's module reference is in
[console/README.md](../console/README.md).

## How the project is organised

There are two apps in one Express server. `server.js` (`npm start`) loads
`storefront/app.js`, which mounts the console as a sub-app.

| Folder | What it is |
| --- | --- |
| `server.js` | The single entry point. Loads `.env`, starts the app |
| `storefront/` | The shopper site: routes, views, browser scripts, services, config |
| `console/` | The merchant console, mounted at `/demo`, `/api/demo` and `/health` |
| `console/lib/` | Domain code: Braintree wrappers, catalogue, money, payments, records |
| `console/presentation/` | Turns domain results into view models and wording for the pages |
| `data/` | The storefront catalogue (`devices.js`, `plans.js`). `data/runtime/` is local state and git-ignored |
| `docs/` | Presenter and engineering documents |

The request path is route, then domain module, then gateway. A console route in
`console/routes/` parses input and answers. It calls a module in `console/lib/`,
which calls `console/lib/braintree/` for Braintree work. Nothing else calls the SDK.

Rules that keep changes small:

- Cross-app imports go through the other app's entry module only. The storefront
  imports from `console/index.js`. Nothing imports into `console/lib/` from the storefront.
- Shared wording lives in `console/public/scripts/console/labels.js`. That file
  works in Node and in the browser, so the server and the page show the same words.
- Payment presets are built in `console/lib/demo/scenarios.js`. Money rules are in
  `console/lib/money/`.
- Errors that reach a JSON client go through `sendProblem` and `ApiProblem` in
  `console/lib/http.js`.

## Add a console page

Example: a page at `/demo/notes`. The header and the storefront's console menu
list the pages by hand, so both need an entry.

1. Create `console/routes/notes.js`. Export `createNotesRouter({ ... } = {})` that
   returns an Express router, as `console/routes/reports.js` does. Render with
   `res.render('notes', { layout: false, ...model })`.
2. Create `console/views/notes.hbs`. Start with a comment that says what the page
   is. Use `{{> console/head title="..." stylesheet="notes" description="..."}}`
   and `{{> console/header current="notes" skipHref="#main" skipLabel="..."}}`.
   The `current` value must match the header's `eq` test in step 4.
3. Add `console/public/css/console/notes.css` if the page needs styles. The head
   partial loads it when `stylesheet="notes"` is passed. Add a browser script in
   `console/public/scripts/` only if the page needs one. Load it at the end of the view.
4. Add the link in `console/views/partials/console/header.hbs`, in the `console-nav-list`
   (or the Presenter panel for presenter-only pages). Use the same `aria-current` pattern.
5. Mount it in `console/app.js`. Require the factory and add a line in the router
   block with the other `app.use('/demo/...')` calls. Put it before `app.use('/demo', ...)`,
   which catches the runner. Add a `notes` key to `routers` so tests can inject a replacement.
6. Add the same link to the console menu in `storefront/views/layouts/main.hbs`
   (the `nav-tool-list` block) if shoppers should reach it from the storefront.
7. Add tests in `console/test/notes.test.js`. Check `mount-order.test.js` and the
   source invariants test still pass.

## Add a payment preset

A preset is one row in the "Run a payment" picker. Example: a new scenario.

1. In `console/lib/demo/scenarios.js`, write a builder function (for example
   `notesPreset({ catalog, home })`) that returns `null` when the Sandbox accounts
   cannot take it, as the existing builders do. Return the preset's fields, using the
   same helpers (`getDemoAmount`, `getSandboxOutcomeAmount`, `resolveRoute`).
2. Add the function to `PRESET_BUILDERS` in the same file.
3. Give the preset a `role`. If it belongs in the lead row, add the role to
   `LEAD_ROLE_ORDER` (and the fallback order if it replaces the bank decline).
   Otherwise add the role to `PRESENTATION_ROLE_ORDER` so it sorts under "More payment types".
4. If the preset needs a new flow (a payment method or charge mode the runner does not
   have), the runner in `console/public/scripts/demo.js` and the endpoint in step 4 of
   "Add a console endpoint" are also needed. A preset that only changes amount, route
   or expected outcome needs no browser change, because `routes/payments.js` renders
   every preset from the model.
5. Update `console/test/scenarios.test.js` for the new role and amount.

## Add a merchant account currency

Merchant accounts are discovered from Braintree, so a new currency starts in the
Braintree Sandbox dashboard. The demo then needs three things to know about it.

1. Create the merchant account in the Sandbox dashboard, then refresh the catalogue
   (startup discovery, or `POST /api/demo/catalog/refresh`).
2. Add a fixed demo rate for the currency to `DEMO_GBP_RATES` in
   `console/lib/money/demo-fx.js`. The catalogue refuses a currency with no rate
   (`validateDemoRatesForCurrencies`, called from `console/lib/catalog/service.js`).
3. If the currency has no decimal places, add it to `BRAINTREE_ZERO_DECIMAL_CURRENCIES`
   in `console/lib/money/currency.js`, using the Braintree currency reference.
4. Assign the account in the Routing rules page (`/demo/routes`). The page writes the
   policy file to the folder named by `POLICIES_DIRECTORY` in `console/paths.js`.
   `console/config/routing-policies/example.json` shows the format.
5. Update the currency tests in `console/test/` if they list currencies, then run `npm test`.

## Add a storefront page

Example: an `/about` page.

1. Create `storefront/routes/about.js` with an Express router, as
   `storefront/routes/plans.js` does. Read catalogue data from `data/`.
2. Create `storefront/views/about.hbs`. It renders inside `storefront/views/layouts/main.hbs`
   by default.
3. Mount the router in `storefront/app.js`. Require it with the other routers and add
   an `app.use('/about', aboutRouter)` line before the `app.use('/', homeRouter)` line.
4. If the page belongs to a header tab, add an entry to `NAV_LINKS` in
   `storefront/nav.js`. Its `pattern` decides when the tab is current. The layout
   loops over the table, so nothing else changes. A page that is not a tab needs no nav change.
5. Add a test in `storefront/test/about.test.js` that requests the page.

## Add a payment method

Card and PayPal are the only methods the runner implements. Adding a method is more than a list entry.

1. Add the method's key to `PAYMENT_METHOD_ORDER` in `console/lib/payment-methods.js`.
   It is then known to the routing and catalogue code.
2. Add its label to `PAYMENT_METHOD_LABELS` in `console/public/scripts/console/labels.js`.
   The server and the page both read it.
3. To accept it in the runner, add it to `IMPLEMENTED_PAYMENT_METHODS` in the same file, and
   add its nonce type to `PAYMENT_METHOD_NONCE_TYPES` and its instrument type to `PAYMENT_INSTRUMENT_TYPES`.
   `console/lib/payments/payment-method-rules.js` and `nonce.js` read these.
4. Add the Braintree request for the method in `console/lib/payments/one-time-payment.js`
   (or the recurring module), and the browser flow in `console/public/scripts/demo.js`.
5. Add tests in `console/test/payment-methods.test.js` and `payments.test.js`.

Until step 3, the method is known but the runner refuses it (`paymentMethodProblem` in `console/lib/payments/payment-method-rules.js`).

## Change a label

- Console wording that is shown on more than one page or sent by the server: edit the
  object in `console/public/scripts/console/labels.js`. Keep the key names. Export a new
  object by adding it to the `api` list at the bottom of the file.
- Console wording used by one route or view: edit the view, or the presentation module
  in `console/presentation/` that builds it.
- Storefront wording: edit the view in `storefront/views/`. There is no label module for the storefront.
- Run `console/test/labels.test.js` and the affected presentation test.

## Add a console endpoint

Example: `GET /api/demo/notes`.

1. Add the route to the router in `console/routes/api.js` (or the domain router that owns
   the area, such as `recurring-api.js`). Keep the handler short: parse input, call a
   module in `console/lib/`, and answer.
2. Put the logic in `console/lib/` (a new module, or an existing one that owns the area).
   Call Braintree only through `console/lib/braintree/`.
3. For errors, answer with `sendProblem(res, new ApiProblem(status, code, message))` from
   `console/lib/http.js`, as `console/routes/api.js` does. The app-level error handler does
   not read `ApiProblem`, so do not rely on `next(error)` for it.
4. If a browser script calls it, make the request with `window.MerchantDemo.requestJson`
   (defined in `console/public/scripts/console/common.js`).
5. You get JSON body parsing and the same-origin and local-only guards for free, because
   they apply to every path under `/api/demo`. Do not add them again in the route.
6. Add tests in `console/test/api.test.js` (or the matching domain test).
