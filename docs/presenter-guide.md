# Presenter guide

This guide is for Braintree sales people and solution engineers presenting the Merchant & Co. demo. The storefront carries the demo. The shopper's natural path runs from the product page to the basket and then to checkout, and along the way it shows Braintree features: express checkout, Hosted Fields, the 3D Secure scenarios, PayPal and Pay Later, Apple Pay, Google Pay, saved cards, recurring plans and pay by bank. A stage tracker and a developer panel show what happens at each step, including the request and response for each Braintree call.

After the sale, the merchant console becomes the back office. **Activity** opens the storefront sale, where the presenter can capture, refund or void it. **Disputes** and **Reports** follow. **Run a payment** is an extra, for routing payments across merchant accounts.

The demo runs on the Braintree Sandbox. Everything on screen is test data, and no real money moves.

Labels in this guide are the ones on screen. Where a label depends on the payment type or the result, the guide says so. Merchant account names and IDs differ in every Sandbox, so the guide does not list them.

The timed scripts are in [demo-scripts/](demo-scripts/). The test cards are in one table, [sandbox-test-data.md](sandbox-test-data.md#test-cards). Other sections link to it.

**Timings are estimates** until you have timed a full rehearsal. Mark each one as you go.

Items marked **check in rehearsal** depend on your Sandbox or on PayPal's own behaviour. Confirm them on the presenting computer before you show them.

## Before the day

### Sandbox prerequisites

Complete these in the Braintree Sandbox Control Panel before the first session. The gear icon opens **Account Settings** and the other settings named below.

- [ ] **Storefront merchant accounts.** Have an active account for pounds (GBP), with one default account. The storefront card and PayPal payments use it. Check the account IDs on **Readiness check** (`/demo/preflight`), with **Detail level** set to **Technical**.
- [ ] **Euro account for pay by bank.** Pay by bank needs an active EUR account. Without one, the Pay by bank section stays hidden. The console's **Run a payment** page can show the same accounts under **Your merchant accounts**.
- [ ] **Local payment methods (iDEAL and Bancontact).** Check in rehearsal that local payment methods are enabled for this Sandbox. The Sandbox is linked to PayPal's Sandbox, and Braintree's notes say local payment methods cannot be vaulted or used for recurring charges. If they are not enabled, the section stays hidden, and the panel's Technical view says so.
- [ ] **3D Secure settings.** The four scenario cards (frictionless pass, challenge pass, challenge fail, frictionless fail) must behave as listed in [the test-card table](sandbox-test-data.md#test-cards). Run each one once in rehearsal, including the Sandbox challenge page.
- [ ] **PayPal Sandbox buyer.** Have a PayPal Sandbox buyer account ready and signed in on the presenting computer's browser. You need it for the PayPal button, the Pay Later button and the returning PayPal customer. The console and storefront show only the PayPal and Pay Later buttons. The Pay Later label can appear in another language, and that label comes from PayPal. Check it in rehearsal.
- [ ] **Pay Later.** Storefront pages can show a Pay Later message from PayPal, under the menu bar. The Pay Later button sits beside PayPal on the device page, the basket and checkout, only when PayPal says it is eligible for the buyer. Plan pages show the message but no button. PayPal's eligibility for Sandbox buyers is not documented, so check it in rehearsal.
- [ ] **Express checkout.** The **Express checkout** label appears on the device page and the basket only when a wallet or PayPal button renders. Check in rehearsal which buttons show on your presenting computer.
- [ ] **Returning PayPal customer.** Set-up is in [Returning PayPal customer](#returning-paypal-customer) below. Check the personalised button in rehearsal, because automated checks cannot sign in as a Sandbox buyer.
- [ ] **Apple Pay (optional).** It shows only in Safari, on an Apple device that can pay, on an HTTPS address. Register the tunnel domain under **Apple Pay Options**, then **Web Domains (Safari)**. See [presenting-over-https.md](presenting-over-https.md). It does not appear on `localhost`, so skip it if you will not show Apple Pay.
- [ ] **Google Pay (optional).** Turn on Google Pay (gear icon, then **Account Settings**, then **Payment Methods**). It needs a secure page, so check it on the presenting computer.
- [ ] **Recurring plans.** A saved card is set up on a plan page, and recurring charges run from the console. Check that the plan pages load and that the console's recurring preset is listed among the lead presets on **Run a payment**.
- [ ] **Disputes.** Disputes can take time to appear. Run the chargeback dispute preset early in the session.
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
[ ] Storefront at 1280 x 720: the device page shows the price, the Pay Later message and the stage tracker
[ ] Device page: Add to basket. Basket: PayPal and Pay Later show above Checkout (in view at 1280 x 720)
[ ] Checkout: guest, shipping (United Kingdom or Ireland), payment step. The tracker shows Checkout as current
[ ] Scenario picker: Frictionless pass fills the card fields. Its outcome line reads "Bank check passes. Braintree authorises the payment."
[ ] One frictionless pass payment completes; the 3D Secure step in the panel shows Expected and Braintree returned
[ ] Challenge pass: the Sandbox page asks for 1234; the payment completes
[ ] Challenge fail and frictionless fail: each stops before any payment, with "Nothing is charged."
[ ] Your own test card: fields are empty, and the outcome line is neutral
[ ] Pay by bank: iDEAL or Bancontact opens its window, and the euro line reads "No real money moves." (or the section stays hidden, and you note why)
[ ] PayPal payment completes with a Sandbox buyer (fresh approval)
[ ] Returning PayPal customer: after a plan bought with PayPal, the device page shows the saved account (check in rehearsal)
[ ] Confirmation: "Order confirmed" is the last step; "View in the merchant console" opens the sale in Activity
[ ] Activity: the storefront sale shows as "Storefront purchase", with the Storefront tag; capture, refund or void works as Braintree's status allows
[ ] Panel in Technical: the request and response blocks show, with no card number beyond BIN and last 4, no CVV, no full nonce
[ ] Plan page: saved card set-up, then Run next billing cycle works in the console (the recurring preset is a lead preset on Run a payment)
[ ] Decline and rejection presets in the console stop with a plain message and nothing approved
[ ] Reports: Update report works for "Last 24 hours"
[ ] Disputes: Check for disputes now runs; the dispute preset's dispute appears (or after a short wait)
[ ] (If used) Apple Pay: device signed into a Sandbox tester; button appears over HTTPS in Safari
[ ] Routing rules: sign-in works with the passcode; Restore starting routing is tested and reverted
[ ] Reset demo: Clear activity history is tested; the Braintree objects are still in the Control Panel
[ ] Presenter bar: Hide bar and Show presenter bar work; What's happening opens from the bar
[ ] Timed run of the 10-minute script: record the real times and update the estimates
[ ] Second browser tab open on localhost (console), not on a tunnel address
[ ] Control Panel open in a separate window, not on the shared screen
```

## The journey, in order

The storefront journey has five parts. Each one ends on the screen named in **Ends on**. The timed scripts are [10-minute business demo](demo-scripts/10-minute-business-demo.md) and [15-minute technical demo](demo-scripts/15-minute-technical-demo.md).

The panel, **What's happening**, follows the journey. Open it from the presenter bar before you start (see [The developer panel](#the-developer-panel-whats-happening) below).

### 1. Product page (about 1.5 minutes)

**Ends on:** the device page, with **Add to basket** in view.

**Open:** a phone in the storefront, for example the iPhone (`/devices/iphone-16-pro`).

**Show:**

- The **Express checkout** label above the wallet buttons: PayPal, Pay Later, and Apple Pay or Google Pay where they render.
- PayPal's Pay Later message under the menu bar, and the Pay Later button beside PayPal.
- The stage tracker in the panel: **Product** is current.

**Say:** "A shopper can pay from this page. Express checkout skips the basket and the checkout steps."

**Notice:** the Pay Later message and button come from PayPal. The demo writes no Pay Later copy. If they do not show, PayPal has not offered them for this browser, and the stop still works.

**Braintree products:** PayPal Checkout, Pay Later messaging, Apple Pay, Google Pay.

### 2. Basket (about 1 minute)

**Ends on:** the basket, with **Checkout** in view.

**Show:** the express area sits above **Checkout**, so PayPal and Pay Later are in the first view. Check that they show at 1280 x 720 with one phone in the basket.

**Express from the basket.** Selecting PayPal, Pay Later or a wallet from the basket is an express payment. The tracker marks **Basket** and **Checkout** as skipped.

**Say:** "Express checkout is for shoppers who want to pay in one step. The standard path goes through checkout, so the shopper can add a shipping address and choose a payment method."

### 3. Checkout (about 4 minutes)

**Ends on:** the payment step, before **Place order**, or the result of the last payment.

**Open:** **Checkout**, **Continue as guest**, enter a shipping address (United Kingdom or Ireland), then **Continue to payment**.

**Show, in this order:**

1. **Hosted Fields.** The card fields are Braintree's secure fields, and the text under them reads "Your card details are encrypted and securely processed by Braintree." The panel's **Card fields ready** and **Card details secured** steps show when they load and when the card is turned into a one-time token.
2. **The 3D Secure scenario picker.** Choose one of the five options (see the next section).
3. **Saved cards.** On a one-time payment, **Use saved payment method** lists saved cards. A saved PayPal account appears only through the PayPal button.
4. **PayPal.** Select the PayPal button, approve in the PayPal Sandbox window with a Sandbox buyer, and read the **PayPal ready** and **Approved in PayPal** steps.
5. **Wallets.** Apple Pay and Google Pay appear only where the browser and device allow them.
6. **Pay by bank.** On a checkout with a EUR account, the **Pay by bank** section offers iDEAL (Netherlands) and Bancontact (Belgium). See [Pay by bank](#pay-by-bank).

**Say:** "The card details go to Braintree's secure fields, not through our server. The panel shows each step as it happens, and the 3D Secure step shows what we expected next to what Braintree returned."

**Do not:** place a real order on a live site, and do not promise a wallet, PayPal button or bank button on a device you have not tested.

**Braintree products:** Hosted Fields, 3D Secure 2, PayPal Checkout, Pay Later messaging, Apple Pay, Google Pay, Customer vault, local payment methods.

### 4. Confirmation (about 1 minute)

**Ends on:** the confirmation page.

**Show:** **Order confirmed** as the last step in the panel, with the server's trace in Technical view. For a pay by bank sale, the page shows "Charged in euros: €X at a demo exchange rate of Y. No real money moves." The **View in the merchant console** button appears only when you are on the presenting computer and the console is reachable.

**Select:** **View in the merchant console**. It opens the sale in **Activity** (`/demo/log#event-…`).

**Say:** "The sale is in the back office now. The merchant can act on it from here."

**Notice:** the transaction ID line on the confirmation page shows in Technical view only.

**Braintree products:** Sale (`transaction.sale`), Transaction search.

### 5. Activity, Disputes and Reports (about 3 minutes)

**Ends on:** the storefront sale's row in **Activity**, then **Reports** if you have time.

**Show in Activity:** the row reads **Storefront purchase**, with a **Storefront** tag. Open it. The actions depend on Braintree's current status: **Capture full amount**, **Partial capture**, **Void transaction**, **Refund remaining amount** or **Partial refund**. In Sandbox, **Settle now · Sandbox only** settles a sale for the demo. Each action is its own row in the log.

**Show in Disputes (if time):** **Check for disputes now**. A storefront sale is recorded as a verified sale when its account is active, so the check can find it. Check in rehearsal. Accept and evidence actions appear only on a case linked to a sale made in this console.

**Show in Reports:** **Update report** for "Last 24 hours", then **By merchant account**. Storefront sales are in the totals. Settled sales appear in a batch on the next settlement date.

**Say:** "Capture, void and refund are separate actions, and each one is recorded. The log checks Braintree's status live."

**Notice:** a sample dispute is tagged **Sample** and reads "Sample, not a real sale". Samples cannot be accepted or evidenced.

**Braintree products:** Authorisation, Capture, Refund, Void, Settlement batch summary, Disputes API, Transaction search, Webhooks.

**Do not:** claim an action worked until the page shows Braintree's result. If a row says the result is unknown, do not retry (see [Recovery](#recovery)).

### Run a payment (extra, about 2 minutes)

**Open:** **Run a payment** in the header (`/demo/payments`). Use it only when the audience asks about routing across merchant accounts.

**Show:** the home-currency one-time purchase. Select **Check where it goes**. Under **Routing and proof**, **Goes to** names the account, and the reason sits under it. After the payment, the proof shows **Confirmed: Braintree processed this as planned**.

**Say:** "Every payment run from this console is routed by rule to a merchant account. The browser does not choose the account."

**Do not:** say storefront sales follow these rules. Storefront checkout uses the store's own account.

The four lead presets are the home purchase, PayPal, recurring billing and the bank decline. The bank check preset, authorise now and capture later, the chargeback dispute and the no merchant account preset sit under **More payment types**. The presenter notes on that page list the test cards.

## Test cards and 3D Secure scenarios

The storefront's scenario picker prefills Hosted Fields with a Braintree test card, so the shopper sees the bank check that card triggers. The picker sits on checkout payment and on the card payment panel of the plan and billing-model pages. The device page has no card form.

| Choice on screen | What the bank does | Expected result shown in the store |
| --- | --- | --- |
| **Frictionless pass** | No bank page | Bank check passes. Braintree authorises the payment. |
| **Challenge pass** | The bank page asks for code `1234` | Bank check passes. Braintree authorises the payment. |
| **Challenge fail** | The bank page asks for code `1234`, then the check fails | Bank check fails, so the store stops before taking payment. Nothing is charged. |
| **Frictionless fail** | No bank page | Bank check fails, so the store stops before taking payment. Nothing is charged. |
| **Your own test card** | Depends on the card you type | No expected result. The fields are left empty. |

The card numbers for each choice are in [the test-card table](sandbox-test-data.md#storefront-scenario-picker). The picker fills them in for you.

**How it works.** Choosing a scenario re-creates Hosted Fields with the number, the expiry `01/29` and the CVV `123` filled in. The CVV is never shown in the panel. The outcome line under the picker shows the expected result before you pay.

**What the panel shows.** The 3D Secure step reads **Expected** next to **Braintree returned**. If they differ, it says **They differ**, and the store follows what Braintree returned. If liability does not shift to the bank, the store stops with "Card authentication was not completed." That is the store's rule, and it applies to every scenario. A fail scenario stops before any payment is sent.

**Say:** "Each card triggers a different bank response. The store takes what Braintree returns, and the panel shows whether that matches what we expected."

**Do not:** promise a result for a real card or a real bank. The bank decides.

**Check in rehearsal:** that Hosted Fields accepts the prefilled number, expiry and CVV in your Sandbox, and that each scenario gives the expected result. The prefill has not yet been checked live.

For the console's own bank check, the standard test card and the other cards, see [sandbox-test-data.md](sandbox-test-data.md#test-cards).

## Payment types

### PayPal, Pay Later and returning PayPal customers

- **PayPal** works on the device page, the basket, checkout and plan pages. On a one-time payment, the PayPal button and the Pay Later button sit side by side. Each payment needs a fresh approval in the PayPal Sandbox window.
- **Pay Later** is PayPal's own message and button. Pay Later is not offered on a saved PayPal account, or on plan pages, because PayPal does not allow Pay Later on reference-transaction and recurring integrations.
- **Returning PayPal customer.** A shopper whose PayPal account is saved from an earlier purchase can see the saved account on the PayPal button. See [Returning PayPal customer](#returning-paypal-customer).

### Apple Pay and Google Pay

Both show in the express area when the browser and device allow them. Apple Pay appears in Safari on Apple devices, on an HTTPS page. Google Pay needs a secure page and must be enabled in the Sandbox. See [presenting-over-https.md](presenting-over-https.md).

### Saved cards and recurring plans

- **Saved cards (vault).** On a plan page, the card is saved for future charges. The save is one of the Braintree calls in the server's trace, with its redacted request and response in Technical view.
- **Recurring plans.** A plan page starts a recurring plan. The console's **Run next billing cycle** charges the saved card again from the console. Repeat charges show as merchant-initiated in Technical view.
- **Plan pages and billing models** (`/basic`) are optional and leave the main storefront path. Use them only if asked.

### Pay by bank

**Pay by bank** appears on checkout payment only when the server's quote includes a EUR amount (a EUR account exists) and Braintree's local payment client loads. Otherwise the section stays hidden.

- **Options.** **iDEAL (Netherlands)** and **Bancontact (Belgium)**.
- **Copy.** "Charged in euros: €X at a demo exchange rate of Y. No real money moves." The rate is a demo rate, not a live rate.
- **Flow.** The shopper picks a bank. A bank window opens. The shopper approves there, and the store then takes the payment in euros. The panel shows **Bank window opened** and **Bank payment approved**.
- **Cancel or block.** If the window is closed or blocked, the store says so in plain words, and nothing is sent.
- **Not vaulted, not recurring.** Braintree does not allow vaulting or recurring charges with local payment methods, so a bank payment never saves a card.
- **Not available.** If the section is hidden, the panel's **Pay by bank unavailable** step explains. In Technical view it says "Local payment methods are not enabled in this Sandbox".

**Say:** "Bank payments are in euros. iDEAL is for the Netherlands and Bancontact for Belgium. The demo rate is illustrative, and no real money moves."

**Do not:** say the bank section shows for every shopper, or promise it on a Sandbox that has not enabled local payment methods.

## The developer panel (What's happening)

**What's happening** is a presenter-only panel. It sits on the right of the storefront and does not move the page. It is closed by default.

**How to open it.** Select **What's happening** in the presenter bar. Select **Close**, or press **Escape**, to close it. Focus returns to the button. Whether it is open is remembered for the browser session.

**The stage tracker.** The tracker sits at the top of the panel and stays visible. It has seven stages:

| Stage | What it covers |
| --- | --- |
| **Product** | The device page |
| **Basket** | The basket |
| **Checkout** | The checkout steps before payment |
| **Payment details** | Card fields, PayPal approval, a wallet sheet or the bank window |
| **3D Secure** | Cards only. Skipped for wallets, PayPal and bank payments |
| **Authorisation** | The store's server takes the payment (`transaction.sale`) |
| **Confirmation** | The order is confirmed |

A stage is **done**, **current**, **skipped** or **pending**. Express payments mark Basket and Checkout as skipped.

**Business view.** The panel lists each step in plain words. For a 3D Secure scenario it shows the **Expected** and **Braintree returned** pair, with a plain line when they differ.

**Technical view.** Each step expands to show its endpoint (for example `POST /api/storefront/pay`, `hostedFields.tokenize()` or `threeDSecure.verifyCard()`), then a **Request** and a **Response** block. Each block is monospace JSON with a **Copy** button. The blocks are collapsible, and whether each one is open is kept for the page.

**What the blocks redact.** Nothing shows a full card number, a CVV, a full nonce, a client token, device data or a full email address. A nonce appears as a short form such as `tokencc_…4f2a`, a client token as its length, device data as "[device data collected]", an email as `t***@example.com`, and a card number as its BIN and last four. If a block shows a value you did not expect, say so and do not copy it.

**Clear.** **Clear** removes the listed steps. The tracker starts fresh each time a payment page loads.

**Where the list starts.** A payment page (the device page's express area, the basket, checkout payment and the plan page) starts a fresh list and tracker. The order confirmation page continues the list, so the steps from the payment stay in view. Other pages show the last list, read-only.

**What it does not do.** It never shows a step that did not happen. It is not for the shopper, so do not leave it open when you hand over the screen.

**Check in rehearsal:** open the panel on the device page, go through checkout and confirm the stages, the Business and Technical switch and the confirmation page.

## Returning PayPal customer

A returning PayPal customer is a shopper whose PayPal account is saved from an earlier purchase. On a device page, basket or checkout payment step, PayPal can show the saved account on its button, with a way to change the payment method within PayPal's own screen. This is Braintree's returning-customer experience. The demo sets it up on one-time pages only.

**Set-up for the presenter (buy a plan first, then a device):**

1. Open a plan (**Plans**, then a plan), and choose **PayPal**. Sign in with the PayPal Sandbox buyer and approve. This saves the PayPal account for the storefront shopper. Plan pages use the saved-payment flow, so PayPal's Pay Later button does not appear there.
2. Use the same browser session. Open a device page, select **Add to basket**, then open the basket.
3. The PayPal button shows the saved account. Check that it does. Continue to checkout only if you want to show the payment; otherwise stop there.
4. Say the PayPal screen lets the buyer change the payment method. Do not promise a particular display: PayPal decides what the buyer sees.

**Check in rehearsal, every time:** the personalised PayPal button. Automated checks cannot sign in as a Sandbox buyer.

**What the demo does behind the scenes.** When a saved PayPal account exists for the shopper, the server marks the client token as a returning PayPal customer. It carries no account ID. On one-time pages the PayPal button then starts with Braintree's returning-customer option. That option is never set on plan pages. The panel shows **Returning PayPal customer** when the option is used.

**Do not:** say the PayPal button will always show the saved account. Do not promise it for a particular buyer or amount.

## Business view and Technical view

The switch in the panel header, and the switch in the console header, have two buttons, **Business** and **Technical** (the group is labelled Detail level). **Business** is the default. Your choice is remembered for this browser session, and the storefront panel and the console use the same choice.

- **Business** hides endpoints, request and response blocks, merchant account IDs, the decision trace and the fraud fields.
- **Technical** shows the endpoint, the redacted request and response for each Braintree call, merchant account IDs, the decision trace, and the fraud fields where the console shows them. Switch to it when an engineer asks, and switch back afterwards.

## The console (back office)

### Activity (`/demo/log`)

The record of every payment and action, redacted. Storefront sales appear as **Storefront purchase**, with a **Storefront** tag. Each row opens to show its actions. A payment run from **Run a payment** appears here too. **Clear activity history** is in Activity. It clears the local record only.

### Disputes (`/demo/disputes`)

The inbox of disputes this demo has recorded. **Check for disputes now** asks Braintree about recent sales. **Send sample notification** records a sample. Only disputes on sales made in this demo can be acted on.

### Reports (`/demo/reports`)

Read-only payment totals across every merchant account, for "Last 24 hours" or "Last 7 days". Amounts are never added across currencies. The report counts every transaction on the merchant accounts in its window, including other people's.

### Readiness check (`/demo/preflight`), Routing rules and Run a payment

- **Readiness check** shows the merchant accounts, plans and notifications, and holds **Reset demo** (under **Presenter**).
- **Routing rules** (`/demo/routes`) shows which merchant account each payment type uses. Changing a rule needs the presenter passcode.
- **Run a payment** (`/demo/payments`) is the routing extra. Its presenter notes list the test cards and the trigger amounts.

## Recovery

| What you see | What to do |
| --- | --- |
| "Payment scripts could not load. Check your connection and refresh." | Refresh the page. If it fails again, check the connection and the Sandbox credentials, then try once more before you move on |
| "Card payments are currently unavailable. Choose another payment option." | Card fields did not load. Refresh, then use PayPal, a wallet or pay by bank, if they show. Say so if you cannot recover |
| "Card authentication was not completed. Please try again." | A pass scenario did not shift liability to the bank, so the store stops. Try once more with the same card. If it still fails, say so and move on |
| "PayPal is not available in this browser." or "The PayPal Sandbox button could not start." | Allow pop-ups for this site, or use Chrome. Refresh and try again. If it still fails, skip PayPal and say so |
| "PayPal was closed before approval. No payment was sent." | Select PayPal again. Closing the window is safe |
| "That PayPal approval belongs to an earlier check, so nothing was sent. Check the payment again." | Approve again. Each PayPal payment needs a fresh approval (the console's wording, shown in the Run a payment page) |
| **Pay by bank unavailable** in the panel | Local payment methods are not enabled, or there is no EUR account. Say so, and continue with the card path |
| "Bank payment cancelled. Nothing was charged." | The window was closed. Select the bank again if you want to show it |
| "The bank window could not open. Allow pop-ups for this site, then try again." | Allow pop-ups for this site, then select the bank again |
| **They differ** in the 3D Secure step | Braintree returned something other than the scenario expected. Say so. The store followed Braintree. Do not retry to force a result |
| "Do not retry until you have checked the Braintree Sandbox Control Panel, then check the payment again." | Do not retry. Open the transaction in the Control Panel, then check the payment again |
| Nothing in **Disputes** | Select **Check for disputes now**. If there is still nothing, run the dispute preset, then check again. **Send sample notification** is an honest fallback if you label it as a sample |
| "No notifications received yet." | Say so. Do not claim live notifications |
| "Routing rules are switched off" | The presenter passcode is not set. Set `DEMO_PRESENTER_PASSCODE` in `.env` before the session. Do not show `.env` |
| The panel shows no steps | Refresh the page you are on. It starts a fresh list on a payment page |

## What not to claim

- **Not production.** Everything is Sandbox test data. Do not imply a live launch, live pricing or go-live approvals.
- **Demo exchange rates are not live rates.** Amounts are converted at fixed demo rates. Say so if the amounts are compared with real prices, including the euro amount on pay by bank.
- **Bank decisions.** 3D Secure and exemptions are the bank's decision. Do not promise that a payment will be approved, exempted or that liability has moved, unless the panel shows it.
- **Storefront sales and routing.** Storefront checkout uses the store's own account. Do not say it follows the console's routing rules.
- **Pay by bank.** It is not vaulted and not recurring. Do not say it is available to every shopper, or on every Sandbox.
- **Fraud chargeback liability.** The 3D Secure liability shift covers fraud chargebacks only. It does not cover other disputes, such as item not received or not as described.
- **Apple Pay and Google Pay.** Do not show a payment on a device you have not tested.
- **Pay Later.** The message and button come from PayPal. Do not write Pay Later terms, offers or eligibility, and do not promise Pay Later for a particular buyer or amount.
- **Returning PayPal customer.** Do not promise the saved-account button until you have seen it with a Sandbox buyer.
- **Webhooks.** Do not claim reachability from configuration or from a past notification.
- **Results and figures.** Do not quote conversion uplift, fee rates, interchange savings or conversion rates. The demo does not measure them.

## Resetting between presentations

Two things reset, and they are separate:

1. **Activity history (local only).** Open **Presenter**, then **Reset demo** on **Readiness check**. Tick "I want to clear this demo's activity history.", and select **Clear activity history**. Or, on **Activity**, open **Clear activity history**, select the button in it, and confirm the prompt. This clears the local record only. It does not change anything in Braintree.
2. **Routing (local only).** Routing changes stay until you restore them. On **Routing rules** (passcode), tick "I understand this replaces the current routing rules." and select **Restore starting routing**.

Neither reset deletes Braintree transactions, customers, saved payment methods, subscriptions or disputes. If you want those gone, delete them in the Sandbox Control Panel, or start a fresh Sandbox. A saved PayPal account for a storefront shopper stays in the Sandbox until you remove it there, so the returning-customer button may still show on the next session.

Between sessions, close any open PayPal window. On the storefront, **Hide bar** and **Show presenter bar** control the presenter bar. On a tunnel or LAN address the bar shows no console links, only the note that the console runs on the presenting computer.
