# Presenter guide

This guide is for Braintree account managers and solution engineers presenting the Merchant & Co. demo to UK enterprise merchants. The storefront carries the demo. The shopper's path runs from the product page, through the basket and checkout, to the order confirmation. Along the way it shows Braintree features: express checkout, Hosted Fields with 3D Secure, PayPal and Pay Later, Apple Pay and Google Pay where the device allows them, saved cards for returning customers, and pay by bank.

The storefront header has the logo, **Devices** and **Plans** on the left. On the right are three controls:

- **Merchant console** opens the back office in a new tab: **Run a payment**, **Activity**, **Disputes** and **Reports**, then **Presenter**, with **Readiness check** and **Routing rules**. It appears only on the presenting computer. See [The merchant console](#the-merchant-console-header-menu-in-a-new-tab).
- **The customer switcher** (it reads **Guest**, or the signed-in name) switches the storefront between a guest, a first-time customer and a returning customer. See [Customer types](#customer-types-the-header-switcher).
- **Basket** shows the basket and its item count.

The demo runs on the Braintree Sandbox. Everything on screen is test data, and no real money moves.

Labels in this guide are the ones on screen. Merchant account names and IDs differ in every Sandbox, so the guide does not list them.

The timed scripts are in [demo-scripts/](demo-scripts/). The test cards are in one table, [sandbox-test-data.md](sandbox-test-data.md#test-cards). Other sections link to it.

**Timings are estimates** until you have timed a full rehearsal. Mark each one as you go.

Items marked **check in rehearsal** depend on your Sandbox or on PayPal's own behaviour. Confirm them on the presenting computer before you show them.

## Before the day

### Sandbox prerequisites

Complete these in the Braintree Sandbox Control Panel before the first session. The gear icon opens **Account Settings** and the other settings named below.

- [ ] **Storefront merchant accounts.** Have an active account for pounds (GBP), with one default account. The storefront card and PayPal payments use it. Check the account IDs on **Readiness check** (`/demo/preflight`), with **Detail level** set to **Technical**.
- [ ] **Euro account for pay by bank.** Pay by bank needs an active EUR account. Without one, the **Pay by bank** section stays hidden.
- [ ] **Local payment methods (iDEAL and Bancontact).** Check in rehearsal that local payment methods are enabled for this Sandbox. Braintree's notes say local payment methods cannot be vaulted or used for recurring charges. If they are not enabled, the section stays hidden, so say so and move on.
- [ ] **Bank check cards.** The four storefront bank check cards must behave as listed in [Bank check cards on the storefront](#bank-check-cards-on-the-storefront). Type each one once in rehearsal, including the Sandbox challenge page.
- [ ] **Customer types.** The first switch to **Returning customer** creates a Sandbox customer with a saved test card. Do this in rehearsal, not in front of the audience. See [Customer types](#customer-types-the-header-switcher).
- [ ] **PayPal Sandbox buyer.** Have a PayPal Sandbox buyer account ready and signed in on the presenting computer's browser. You need it for the PayPal button and the Pay Later button. The Pay Later label can appear in another language, and that label comes from PayPal. Check it in rehearsal.
- [ ] **Pay Later.** PayPal decides whether a Pay Later message or button shows. The demo places one message per page, as listed under [PayPal, Pay Later and returning PayPal customers](#paypal-pay-later-and-returning-paypal-customers). The Pay Later button sits beside the PayPal button, and only when PayPal says it is eligible for the buyer. PayPal's eligibility for Sandbox buyers is not documented, so check each placement in rehearsal, including the line on the devices list.
- [ ] **Express checkout.** The **Express checkout** label appears on the device page and the basket only when a wallet or PayPal button renders. Check in rehearsal which buttons show on your presenting computer.
- [ ] **Returning PayPal customer.** Set-up is in [Returning PayPal customer](#returning-paypal-customer) below. Check the personalised button in rehearsal, because automated checks cannot sign in as a Sandbox buyer.
- [ ] **Apple Pay (optional).** It shows only in Safari, on an Apple device that can pay, on an HTTPS address. Register the tunnel domain under **Apple Pay Options**, then **Web Domains (Safari)**. See [presenting-over-https.md](presenting-over-https.md). It does not appear on `localhost`, so skip it if you will not show Apple Pay.
- [ ] **Google Pay (optional).** Turn on Google Pay (gear icon, then **Account Settings**, then **Payment Methods**). It needs a secure page, so check it on the presenting computer.
- [ ] **Disputes.** Storefront sales are not recorded in the console, so **Check for disputes now** looks only at sales made from **Run a payment**. Run the chargeback dispute preset from there early in the session. See the Disputes section below.
- [ ] **Shared Sandbox.** Other people may use the same merchant accounts. **Reports** counts all their traffic too. Check the Sandbox for other activity, or use **Last 24 hours** and say the numbers include shared Sandbox activity.
- [ ] **Presenter passcode.** Set `DEMO_PRESENTER_PASSCODE` in `.env` if you will show **Routing rules**. Without it, that page says "Routing rules are switched off". Do not show `.env` on screen.
- [ ] **Webhooks (optional).** Only if you want live dispute notifications. See [webhooks-and-disputes.md](webhooks-and-disputes.md). Sample notifications work without this.
- [ ] **Credentials.** `.env` holds your Sandbox keys. Keep it out of any screen share.

### Rehearsal checklist

Print this page and tick each line before the session.

```
REHEARSAL: ____________________   Date: __________   Presenter: ____________

[ ] npm start runs; the start-up banner prints "Merchant console: .../demo/log"
[ ] Readiness check: merchant accounts, plans and notifications are as you expect
[ ] Storefront at 1280 x 720: the header shows the customer switcher, the Merchant console menu and the Basket, without wrapping
[ ] Customer switcher: Guest, First-time customer and Returning customer each reload with the right name
[ ] Returning customer: the first switch has created the Sandbox customer (done in rehearsal, not in front of the audience)
[ ] Home: the Pay Later banner shows under the hero (check in rehearsal)
[ ] Devices: the Pay Later line shows next to "Showing N devices" (check in rehearsal)
[ ] Device page: Pay Later message under the price; Express checkout label shows above the wallet buttons. Add to basket
[ ] Basket: the Pay Later message sits under the Total, above Checkout. PayPal and Pay Later buttons are in view at 1280 x 720 (check in rehearsal)
[ ] Guest checkout: email, shipping (United Kingdom or Ireland), payment step. No "Save this card" option
[ ] First-time checkout: goes straight to payment, with Account and Shipping shown as done, shipping filled in, and "Save this card" shown
[ ] Returning checkout: "Pay £X with Visa ··2701" shows in Express checkout on the device page and the basket, with its 3D Secure check; the payment step takes a typed card
[ ] Card 4000 0000 0000 2701 (type it in): the bank check passes and the payment completes
[ ] Card 4000 0000 0000 2503: the Sandbox page asks for 1234, and the payment completes
[ ] Card 4000 0000 0000 2370 and 4000 0000 0000 2925: each stops with the payment not sent
[ ] Pay by bank: iDEAL or Bancontact opens its window, and the euro line reads "No real money moves." (or the section stays hidden, and you note why)
[ ] PayPal payment completes with a Sandbox buyer (fresh approval)
[ ] Returning PayPal customer: after a plan bought with PayPal, the device page shows the saved account (check in rehearsal)
[ ] Confirmation: "Order confirmed" is the last step in the What's happening drawer
[ ] Merchant console menu: each of the six links opens in the console tab; repeat clicks reuse that tab
[ ] Run a payment: a home-currency payment runs; Technical view shows the request and response blocks, with no card number beyond BIN and last 4, no CVV, no full nonce
[ ] Run a payment: the bank decline and the no merchant account presets stop with a plain reason, and nothing is approved
[ ] Activity: the console payment appears, and its actions follow Braintree's status
[ ] Reports: the "Last 24 hours" link loads the totals
[ ] Disputes: the chargeback dispute preset's dispute appears after Check for disputes now (or after a short wait)
[ ] (If used) Apple Pay: device signed into a Sandbox tester; button appears over HTTPS in Safari
[ ] Routing rules: sign-in works with the passcode; Restore starting routing is tested and reverted
[ ] Reset demo: Clear activity history is tested; the Braintree objects are still in the Control Panel
[ ] Presenter bar: Hide bar and Show presenter bar work; What's happening opens from the bar
[ ] Presenter notes: open from the Presenter menu on a console page, and Escape closes them
[ ] Timed run of the 10-minute script: record the real times and update the estimates
[ ] Customer switcher is set back to Guest before the session
[ ] Second browser tab open on localhost (console), not on a tunnel address
[ ] Control Panel open in a separate window, not on the shared screen
```

## Customer types (the header switcher)

The name at the right of the header is the customer the storefront is using. It reads **Guest** or the signed-in name. Select it to open the menu, then choose one of three options. The storefront applies the choice on the server, then reloads the page. The basket stays. The checkout account and shipping details kept for the session are cleared, so they are set again for the new customer.

| Customer | Menu option | At checkout: account | At checkout: shipping | "Save this card" | Saved methods |
| --- | --- | --- | --- | --- | --- |
| Guest | **Guest**. No account. Nothing is saved. | Enter an email, then **Continue as guest** | Empty. Enter an address | Not offered. Guests cannot save a card | None |
| First-time customer | **First-time customer**. Alex Morgan. Signed in, nothing saved yet. | Skipped. Goes straight to payment, with Account shown as done | Filled in with Alex Morgan's address (48 Sample Lane, Bristol BS1 4DJ). You can change it | Offered. Nothing is saved unless the box is ticked and the payment goes ahead | None |
| Returning customer | **Returning customer**. Jordan Lee. Signed in, with a saved card. | Skipped. Goes straight to payment, with Account shown as done | Filled in with Jordan Lee's address (12 Example Road, Leeds LS1 4AP). You can change it | Offered | On the device page and the basket: **Pay £X with Visa ··2701** once the amount is known (**Use Visa ··2701** before then). Its bank check still runs. The payment step takes a typed card |

What to know:

- **Guests and first-time customers start empty.** Each switch to Guest or First-time customer starts a new, empty customer, so nothing from an earlier demo is left over.
- **The returning customer is kept.** The storefront keeps the returning customer under the owner `demo-returning-customer`, so its saved card stays from one session to the next.
- **The first switch to Returning customer calls Braintree.** The storefront creates a Sandbox customer and saves the test card 4000 0000 0000 2701 to it. That card is the frictionless pass card, so the saved-card payment passes the bank check. Later switches reuse the same customer. Do the first switch in rehearsal. If it fails, the menu shows a plain message and the customer does not change.
- **No card data is shown or logged.** The test card number is never shown on the storefront or in the drawer.
- **Switch back to Guest after a session.** The saved card stays in the Sandbox until someone removes it in the Control Panel.

## The shopper journey

The storefront journey has four parts. Each one ends on the screen named in **Ends on**. The timed scripts are [10-minute business demo](demo-scripts/10-minute-business-demo.md) and [15-minute technical demo](demo-scripts/15-minute-technical-demo.md).

The drawer, **What's happening**, follows the journey. Open it from the presenter bar before you start (see [The What's happening drawer](#the-whats-happening-drawer) below).

### 1. Product page (about 1 minute)

**Ends on:** the device page, with **Add to basket** in view.

**Open:** a phone in the storefront, for example the iPhone (`/devices/iphone-16-pro`).

**Show:**

- The Pay Later message under the price.
- The **Express checkout** label above the wallet buttons: PayPal, Pay Later, and Apple Pay or Google Pay where they render. The Pay Later button sits beside PayPal.

**Say:** "A shopper can pay from this page. Express checkout skips the basket and the checkout steps."

**Notice:** the Pay Later message and button come from PayPal. The demo writes no Pay Later copy. If they do not show, PayPal has not offered them for this browser, and the stop still works.

**Braintree products:** PayPal Checkout, Pay Later messaging, Apple Pay, Google Pay.

### 2. Basket (about 1 minute)

**Ends on:** the basket, with **Checkout** in view.

**Show:** the Pay Later message sits under the Total, above **Checkout**. The PayPal and Pay Later buttons sit in the express area just below **Checkout**. Check that **Checkout** and the express buttons are in view at 1280 x 720 with one phone in the basket.

**Express from the basket.** Selecting PayPal, Pay Later or a wallet from the basket pays in one step, without the checkout pages.

**Say:** "Express checkout is for shoppers who want to pay in one step. The standard path goes through checkout, so the shopper can add a shipping address and choose a payment method."

### 3. Checkout (about 4 minutes)

**Ends on:** the payment step, before **Place order**, or the result of the last payment.

**Open:** **Checkout**, then choose the customer in the header first if you have not already (see [Customer types](#customer-types-the-header-switcher)).

- **Guest:** enter an email, then **Continue as guest**. On shipping, check the address (United Kingdom or Ireland), then **Continue to payment**.
- **First-time or returning customer:** checkout goes straight to payment. Account shows as done, with a **Change** button that opens the customer menu on the presenting computer. Shipping shows as done, with a **Change** link, and the shipping details are already filled in. Check the address, then go on.

The payment step has three panels: **Pay with PayPal** (the PayPal and Pay Later buttons), **Pay by card** and **Pay by bank**. Express checkout (the saved card and the Apple Pay and Google Pay wallets, with PayPal) is on the device page and the basket only. The order summary sits beside the panels, with the Pay Later message under the Total.

**Show, in this order:**

1. **Hosted Fields.** The card fields are Braintree's secure fields, and the text under them reads "Your card details are encrypted and securely processed by Braintree." The drawer's **Card fields ready** and **Card details secured** steps show when they load and when the card is turned into a one-time token.
2. **A bank check card.** Type one of the four cards in [Bank check cards on the storefront](#bank-check-cards-on-the-storefront). The storefront does not fill the card in for you.
3. **Save this card.** Shown for a first-time or returning customer, not for a guest. It is saved only if the box is ticked and the payment goes ahead.
4. **Saved card.** Shown for a returning customer, in Express checkout on the device page and the basket, as **Pay £X with Visa ··2701**. The saved card is checked with 3D Secure, as a new card would be.
5. **PayPal.** Select the PayPal button, approve in the PayPal Sandbox window with a Sandbox buyer, and read the **PayPal ready** and **Approved in PayPal** steps.
6. **Wallets.** Apple Pay and Google Pay appear only where the browser and device allow them.
7. **Pay by bank.** On a checkout with a EUR account, the **Pay by bank** section offers iDEAL (Netherlands) and Bancontact (Belgium). See [Pay by bank](#pay-by-bank).

**Back.** On the payment step, **Back** returns a signed-in customer to the basket, and a guest to shipping.

**Say:** "The card details go to Braintree's secure fields, not through our server. The drawer shows each step as it happens, and says whether the bank check passed."

**Do not:** place a real order on a live site, and do not promise a wallet, PayPal button or bank button on a device you have not tested.

**Braintree products:** Hosted Fields, 3D Secure 2, Customer vault, PayPal Checkout, Pay Later messaging, Apple Pay, Google Pay, local payment methods.

### 4. Confirmation (about 1 minute)

**Ends on:** the confirmation page.

**Show:** **Order confirmed** as the last step in the What's happening drawer. For a pay by bank sale, the page shows "Charged in euros: €X at a demo exchange rate of Y. No real money moves."

**Say:** "The order is confirmed. The back office is in the Merchant console menu, in the header."

**Do not:** claim the sale appears in **Activity**. Storefront sales are not recorded in the console; they show in **Reports**. To show capture, refund or void, run a payment from **Run a payment** and use **Activity** for it.

**Braintree products:** Sale (`transaction.sale`), and the vault for a saved card.

## Bank check cards on the storefront

On checkout, type a card into the card fields. The expiry is `01/29`, and any three digits work as the security code (`123` is used below). The storefront does not fill the fields in.

| Card number | Bank page | What the store does |
| --- | --- | --- |
| 4000 0000 0000 2701 (frictionless pass) | No bank page | The bank check passes. The payment goes ahead. |
| 4000 0000 0000 2503 (challenge pass) | Asks for code `1234` | The bank check passes. The payment goes ahead. |
| 4000 0000 0000 2370 (challenge fail) | Asks for code `1234`, then the check fails | The bank check does not pass, so the store stops. The payment is not sent. Nothing is charged. |
| 4000 0000 0000 2925 (frictionless fail) | No bank page | The bank check does not pass, so the store stops. The payment is not sent. Nothing is charged. |

**What the drawer shows.** The 3D Secure step says **Bank check passed**, with the fraud liability moving to the bank, or **Bank check did not pass**. The store follows the result Braintree returns. It does not show an expected result beside it.

**How the store decides.** If liability does not shift to the bank, the store stops with "Card authentication was not completed. Please try again." That rule applies to every card. A failing card stops before any payment is sent.

**Say:** "Each card triggers a different bank response. The store takes what Braintree returns, and the drawer says whether the bank check passed."

**Do not:** promise a result for a real card or a real bank. The bank decides.

For the console's own bank check, with its result choices and its card hints, see [Run a payment](#run-a-payment) and [sandbox-test-data.md](sandbox-test-data.md#test-cards).

## The merchant console (header menu, in a new tab)

The **Merchant console** menu sits in the storefront header, beside the customer switcher and the Basket. It appears only when you are on the presenting computer at `http://localhost`. Each link opens in the console tab, and repeat clicks reuse that tab, so the storefront stays where it is.

| Menu item | Page | Use it for |
| --- | --- | --- |
| **Run a payment** | `/demo/payments` | Routing payments across merchant accounts, the bank check and the failure presets |
| **Activity** | `/demo/log` | The redacted record of payments and actions made from the console |
| **Disputes** | `/demo/disputes` | The dispute inbox, with **Check for disputes now** |
| **Reports** | `/demo/reports` | Read-only payment totals across every merchant account, including storefront sales |
| **Readiness check** (under **Presenter**) | `/demo/preflight` | Merchant accounts, plans and notifications, and **Reset demo** |
| **Routing rules** (under **Presenter**) | `/demo/routes` | Which merchant account each payment type uses. Changing a rule needs the presenter passcode |

The presenter bar has no console link. Use the header menu when you want the console in a new tab.

The console header has the same four pages, then **← Storefront**, a **Presenter** menu (**Readiness check**, **Routing rules**, **Reset demo** and **Presenter notes**) and the **Business** and **Technical** switch. **← Storefront** returns to the last storefront page you had open, in the storefront tab. **Presenter notes** opens in place on every console page, and Escape closes it.

Use the console after the sale, to show the back office. The storefront sale itself is not in **Activity**, so start the console part with a payment from **Run a payment**.

### Run a payment

**Open:** **Run a payment** in the console menu (`/demo/payments`).

**Show:** the home-currency one-time purchase. The route is checked when the preset loads. **Check again** appears only when a fresh check is needed. Under **Routing and proof**, **Goes to** names the account, and the reason sits under it. After the payment, the proof shows **Confirmed: Braintree processed this as planned**.

**Show the bank check:** above the card fields, the **3D Secure 2 bank check** panel shows the result choices and the card to type. The bank check preset uses the currency whose route requires the bank check in this Sandbox's routing rules. In the presenting team's set-up that is EUR.

**Technical view:** switch **Detail level** to **Technical**, then open **Request the browser sent (sensitive data removed)** and **Braintree's response (sensitive data removed)**. The request carries the intent, not the account. The response is the returned transaction.

**Say:** "Every payment run from this console is routed by rule to a merchant account. The browser does not choose the account, and the server checks the account Braintree returns."

**Do not:** say storefront checkout follows these rules. Storefront checkout uses the store's own account.

The four lead presets are the home one-time purchase, the bank check, PayPal and recurring billing. A preset with no route in this Sandbox is left out: there is no PayPal preset if no one-time route enables PayPal. If this Sandbox has no bank check route, there is no bank check preset, and bank decline takes the fourth lead slot, after recurring billing. Everything else is under **More payment types**: authorise now and capture later, the chargeback dispute, the no merchant account preset, the Braintree Subscription preset and, unless it is a lead slot, bank decline. The presenter notes on that page list the test cards.

### Activity (`/demo/log`)

The record of every payment and action made from the console, redacted. Each row opens to show its actions, which depend on Braintree's current status: **Capture full amount**, **Partial capture**, **Void transaction**, **Refund remaining amount** or **Partial refund**. In Sandbox, **Settle now · Sandbox only** settles a sale for the demo. Each action is its own row in the log.

**Say:** "Capture, void and refund are separate actions, and each one is recorded. The log checks Braintree's status live."

**Do not:** claim an action worked until the page shows Braintree's result. If a row says the result is unknown, do not retry (see [Recovery](#recovery)).

### Disputes (`/demo/disputes`)

The inbox of disputes this demo has recorded. **Check for disputes now** asks Braintree about recent sales made from the console. Storefront sales are not among them. **Send a sample notification** (beside **Check for disputes now**, above the inbox) records a sample.

Run the **chargeback dispute** preset from **Run a payment** first, then select **Check for disputes now**. Accept and evidence actions appear only on a case linked to a sale made from this console.

**Notice:** a sample dispute is tagged **Sample** and reads "Sample, not a real sale". Samples cannot be accepted or evidenced.

### Reports (`/demo/reports`)

Read-only payment totals across every merchant account, for "Last 24 hours" or "Last 7 days". Amounts are never added across currencies. Storefront sales appear here, not in **Activity**, once Braintree has them in its search. The report counts every transaction on the merchant accounts in its window, including other people's. Settled sales appear in a batch on the next settlement date.

**Say:** "One report covers every merchant account, grouped by account and currency. Payments can take a short time to appear."

### Readiness check (`/demo/preflight`) and Routing rules (`/demo/routes`)

- **Readiness check** shows the merchant accounts, plans and notifications. It has a **Reset demo** section, and **Presenter** then **Reset demo** in the console header menu goes straight to it.
- **Routing rules** shows which merchant account each payment type uses. Changing a rule needs the presenter passcode.

## Payment types

### PayPal, Pay Later and returning PayPal customers

- **PayPal** buttons appear on the device page, the basket, checkout and plan pages. Check each in rehearsal; approvals are not checked live. On one-time pages, the PayPal button and the Pay Later button sit side by side. Each payment needs a fresh approval in the PayPal Sandbox window.
- **Pay Later** is PayPal's own message and button. Pay Later is not offered on a saved PayPal account, or on plan pages, because PayPal does not allow Pay Later on reference-transaction and recurring integrations.
- **Returning PayPal customer.** A shopper whose PayPal account is saved from an earlier purchase can see the saved account on the PayPal button. See [Returning PayPal customer](#returning-paypal-customer).

#### Pay Later on the storefront

The storefront shows one Pay Later message per page, in one place. PayPal decides whether it shows.

- **Home:** a banner under the hero.
- **Devices:** one line next to "Showing N devices". Check this line in rehearsal, because it is not yet confirmed live.
- **Device page:** under the price.
- **Basket:** under the Total, above **Checkout**.
- **Checkout** (account, shipping and payment steps): under the Total, in the order summary.
- **None** on plans and plan pages, the order confirmation, the 404 page, `/basic` or `/billing`. Monthly plans save a payment method. The demo shows no Pay Later on plan pages, and PayPal's guidance says recurring and saved-payment integrations are not eligible for Pay Later (see `sandbox-test-data.md`).

### Apple Pay and Google Pay

Both show in the express area when the browser and device allow them. Apple Pay appears in Safari on Apple devices, on an HTTPS page. Google Pay needs a secure page and must be enabled in the Sandbox. If Google Pay is not offered, the drawer says "Google Pay is not offered on this checkout." See [presenting-over-https.md](presenting-over-https.md).

### Saved cards

- **First-time customer.** The **Save this card** option is shown at checkout. Tick it and place the order to save the card to Alex Morgan's customer. The next switch to First-time customer starts empty again.
- **Returning customer.** The saved card is offered in Express checkout on the device page and the basket as **Pay £X with Visa ··2701**. Choosing it runs the 3D Secure check again.
- **Guest.** No save option is shown. Guests cannot save a card.

### Pay by bank

**Pay by bank** appears on checkout payment only when the server's quote includes a EUR amount (a EUR account exists) and Braintree's local payment client loads. Otherwise the section stays hidden.

- **Options.** **iDEAL (Netherlands)** and **Bancontact (Belgium)**.
- **Copy.** "Charged in euros: €X at a demo exchange rate of Y. No real money moves." The rate is a demo rate, not a live rate.
- **Flow.** The shopper picks a bank. The bank window opens, and the shopper approves there. The store then takes the payment in euros.
- **Cancel or block.** If the window is closed or blocked, the drawer's step says so in plain words, and the store does not send the payment. The step reads **Bank payment not completed** or **Bank payment did not start**. In Technical view it gives Braintree's code, for example `localPayment.startPayment: CODE`.
- **Not vaulted, not recurring.** Braintree does not allow vaulting or recurring charges with local payment methods, so a bank payment never saves a card.
- **Not available.** If the section is hidden, local payment methods are not enabled, or there is no EUR account. Say so, and continue with the card path.

**Say:** "Bank payments are in euros. iDEAL is for the Netherlands and Bancontact for Belgium. The demo rate is illustrative, and no real money moves."

**Do not:** say the bank section shows for every shopper, or promise it on a Sandbox that has not enabled local payment methods.

### Recurring plans (optional)

A plan page starts a recurring plan, and the card is saved for future charges. Recurring charges run from the console's **Run a payment** page: the recurring preset is one of the lead presets, and **Run next billing cycle** charges the saved card again. Use this only if the audience asks about recurring billing. Say that the store, not the shopper, starts a repeat charge.

Guests on plan pages see "Plans save your payment method, so you need to be signed in." with a **Choose a customer** button, on the presenting computer, that opens the customer switcher.

**Plan pages and billing models** (`/basic`) are optional and leave the main storefront path. Use them only if asked.

## The What's happening drawer

**What's happening** is a presenter-only drawer. It opens on the right of the page, so the page does not move. On the device page and the basket it opens on the left. It is closed by default.

**How to open it.** Select **What's happening** in the presenter bar. Select **Close**, or press **Escape**, to close it.

**What it shows.** Each step of the payment, as it happens: a title and a plain line for the business audience. Steps include **Card fields ready**, **Card details secured**, **PayPal ready**, **Approved in PayPal**, **Bank check passed** or **Bank check did not pass**, **Payment sent to Braintree**, and **Order confirmed**. The newest step scrolls into view.

**Business and Technical.** The switch at the top of the drawer has two buttons, **Business** and **Technical**. Business is the default. In Technical view each step also names the Braintree method behind it, for example `hostedFields.create` or `threeDSecure.verifyCard()`. The drawer shows no request or response bodies. For those, use the Technical view of **Run a payment** in the console. The choice is remembered for the browser session, and the console uses the same choice.

**Clear.** **Clear** empties the list.

**Where the list is kept.** The list is kept for the browser session, so it stays on checkout and on the confirmation page. Closing the drawer does not stop a payment.

**What it does not do.** It never shows a step that did not happen. It is not for the shopper, so do not leave it open when you hand over the screen.

**Check in rehearsal:** open the drawer on the device page, go through checkout, and confirm the steps, the Business and Technical switch, and the confirmation page.

## Returning PayPal customer

A returning PayPal customer is a shopper whose PayPal account is saved from an earlier purchase. On a device page, the basket or the checkout payment step, PayPal can show the saved account on its button, with a way to change the payment method within PayPal's own screen. This is Braintree's returning-customer experience. The demo sets it up on one-time pages only.

**Set-up for the presenter (buy a plan first, then a device):**

1. Open a plan (**Plans**, then a plan), and choose **PayPal**. Sign in with the PayPal Sandbox buyer and approve. This saves the PayPal account for the storefront shopper. Plan pages use the saved-payment flow, so PayPal's Pay Later button does not appear there.
2. Use the same browser session. Open a device page, select **Add to basket**, then open the basket.
3. The PayPal button shows the saved account. Check that it does. Continue to checkout only if you want to show the payment; otherwise stop there.
4. Say the PayPal screen lets the buyer change the payment method. Do not promise a particular display: PayPal decides what the buyer sees.

**Check in rehearsal, every time:** the personalised PayPal button. Automated checks cannot sign in as a Sandbox buyer.

**What the demo does behind the scenes.** When the shopper is a returning customer with a saved PayPal account, the server sends a returning-PayPal flag with the client token. The flag carries no account ID, but the client token itself is made for the Sandbox customer. On one-time pages the PayPal button then starts with Braintree's returning-customer option. That option is never set on plan pages. The drawer shows **Returning PayPal customer** when the option is used.

**Do not:** say the PayPal button will always show the saved account. Do not promise it for a particular buyer or amount.

## Recovery

| What you see | What to do |
| --- | --- |
| "Payment scripts could not load. Check your connection and refresh." | Refresh the page. If it fails again, check the connection and the Sandbox credentials, then try once more before you move on |
| "Card payments are currently unavailable. Choose another payment option." | Card fields did not load. Refresh, then use PayPal, a wallet or pay by bank, if they show. Say so if you cannot recover |
| "Card authentication was not completed. Please try again." | The bank check did not pass, so the store stops. Try once more with the same card. If it still fails, say so and move on |
| The PayPal button does not start, or PayPal is not available in this browser | Allow pop-ups for this site, or use Chrome. Refresh and try again. If it still fails, skip PayPal and say so |
| The PayPal window is closed before approval | Nothing is sent. Select PayPal again. Closing the window is safe |
| "Bank payment cancelled. Nothing was charged." | The window was closed. Select the bank again if you want to show it |
| "The bank window could not open. Allow pop-ups for this site, then try again." | Allow pop-ups for this site, then select the bank again |
| **Bank payment did not start** or **Bank payment not completed** in the drawer | Read the plain line. In Technical view, the code shows the Braintree error. Say the bank payment did not go through, and continue with the card path |
| Pay by bank section is hidden | Local payment methods are not enabled, or there is no EUR account. Say so, and continue with the card path |
| "Could not switch customer. Please try again." | Refresh and try again. For the first switch to Returning customer, check the Sandbox keys. The customer does not change if it still fails |
| Nothing in **Disputes** | Run the chargeback dispute preset from **Run a payment**, then select **Check for disputes now**. If there is still nothing, say that disputes appear once Braintree sends them, and move on. **Send a sample notification** is an honest fallback if you label it as a sample |
| "No notifications received yet." (Disputes, Readiness check) | Say so. Do not claim live notifications |
| "Routing rules are switched off" | The presenter passcode is not set. Set `DEMO_PRESENTER_PASSCODE` in `.env` before the session. Do not show `.env` |
| The drawer shows no steps | Refresh the page you are on. If it stays empty, skip the drawer and say so |

## What not to claim

- **Not production.** Everything is Sandbox test data. Do not imply a live launch, live pricing or go-live approvals.
- **Demo exchange rates are not live rates.** Amounts are converted at fixed demo rates. Say so if the amounts are compared with real prices, including the euro amount on pay by bank.
- **Bank decisions.** 3D Secure and exemptions are the bank's decision. Do not promise that a payment will be approved, exempted or that liability has moved, unless the drawer shows it.
- **Storefront checkout and routing.** Storefront checkout uses the store's own account. Do not say it follows the console's routing rules.
- **Storefront sales in the console.** Storefront sales are not recorded in **Activity**. Do not say they can be captured, refunded or voided from there.
- **Pay by bank.** It is not vaulted and not recurring. Do not say it is available to every shopper, or on every Sandbox.
- **Saved cards.** A saved card is for a signed-in customer. Do not say a guest's card is saved.
- **Fraud chargeback liability.** The 3D Secure liability shift covers fraud chargebacks only. It does not cover other disputes, such as item not received or not as described.
- **Apple Pay and Google Pay.** Do not show a payment on a device you have not tested.
- **Pay Later.** The message and button come from PayPal. Do not write Pay Later terms, offers or eligibility, and do not promise Pay Later for a particular buyer or amount.
- **Returning PayPal customer.** Do not promise the saved-account button until you have seen it with a Sandbox buyer.
- **Webhooks.** Do not claim reachability from configuration or from a past notification.
- **Results and figures.** Do not quote conversion uplift, fee rates, interchange savings or conversion rates. The demo does not measure them.

## Resetting between presentations

Three things reset, and they are separate:

1. **The shopper.** Choose **Guest** from the customer switcher in the header before the next shopper. The basket stays, and the checkout details are cleared.
2. **Activity history (local only).** Open **Presenter**, then **Reset demo** in the console header menu. Tick "I want to clear this demo's activity history.", and select **Clear activity history**. This clears the local console record only. It does not change anything in Braintree.
3. **Routing (local only).** Routing changes stay until you restore them. On **Routing rules** (passcode), tick "I understand this replaces the current routing rules." and select **Restore starting routing**.

No reset deletes Braintree transactions, customers, saved payment methods, subscriptions or disputes. The returning customer's saved card stays in the Sandbox until you remove it in the Control Panel, so the returning-customer set-up may still be there in the next session. A saved PayPal account for a storefront shopper stays in the Sandbox for the same reason.

Between sessions, close any open PayPal window. On the storefront, **Hide bar** and **Show presenter bar** control the presenter bar.
