# Presenter guide

This guide is for Braintree sales people and solution engineers presenting the Merchant & Co. demo. It follows the story on **Start here** (`/demo`): a promise line, then **five stops**, in order, about ten minutes in total. Under the stops, a collapsed **Full walkthrough (eight steps)** holds the longer story, and a **Questions** block links to the readiness check, the routing rules and the products that are not shown live. The timed scripts are in [demo-scripts/](demo-scripts/).

The demo runs on the Braintree Sandbox. Everything on screen is test data, and no real money moves.

Labels in this guide are the ones on screen. Where a label depends on the preset, the guide says so. Preset names follow the currencies discovered in your Sandbox, so "the home currency" means whichever currency your Sandbox uses for its main account.

**Timings are estimates** until you have timed a full rehearsal. Mark each one as you go.

Items marked **check in rehearsal** depend on your Sandbox or on PayPal's own behaviour. Confirm them on the presenting computer before you show them.

## Before the day

### Sandbox prerequisites

Complete these in the Braintree Sandbox Control Panel before the first session. The gear icon opens **Account Settings** and the other settings named below.

- [ ] **Merchant accounts.** Have an active account for each currency you will show, with one default account. Account IDs differ in every Sandbox. Check them on **Readiness check**. Routing rules only choose which active account takes each currency and payment type. They cannot create accounts.
- [ ] **Bank check cards.** Stop 3 needs a route that requires a bank check. Check that the bank check test cards work and that the Sandbox challenge page loads. If no route requires a bank check, stop 3 still runs the routing story, and the bank check preset is missing.
- [ ] **PayPal Sandbox buyer.** Have a PayPal Sandbox buyer account ready and signed in on the presenting computer's browser. You need it for the PayPal stop, the returning PayPal customer (below) and the PayPal outcomes. The console shows only the PayPal and Pay Later buttons. The Pay Later label can still appear in another language, and that label comes from PayPal. Check it in rehearsal.
- [ ] **Pay Later.** Every storefront page can show a slim Pay Later message from PayPal, under the menu bar. The home page has its own banner instead. The Pay Later button sits beside PayPal on the device, basket and checkout pages, only when PayPal says it is eligible for the buyer. PayPal's eligibility for Sandbox buyers is not documented, so check it in rehearsal.
- [ ] **Returning PayPal customer.** Set-up is in [Returning PayPal customer](#returning-paypal-customer) below. Check the personalised button in rehearsal, because automated checks cannot sign in as a Sandbox buyer.
- [ ] **Subscription plans (optional).** The **Braintree Subscription** preset appears only if a plan exists in a currency with a recurring route. Check **Subscription plan coverage** on **Readiness check**.
- [ ] **Fraud Protection Advanced (optional).** Turn on **Premium Fraud Management Tools** (gear icon, then **Fraud Management**). Enable one premium tool at a time. Only the two fraud presets need it. They sit under **More payment types**, and they are not on the five stops. If you do not enable it, skip them.
- [ ] **Dispute test early.** Disputes can take time to appear. Run the chargeback dispute preset early in the session.
- [ ] **Google Pay (optional).** Turn on Google Pay (gear icon, then **Account Settings**, then **Payment Methods**).
- [ ] **Apple Pay (optional).** Register the tunnel domain under **Apple Pay Options**, then **Web Domains (Safari)**. See [presenting-over-https.md](presenting-over-https.md). Skip this if you will not show Apple Pay. It does not appear on `localhost`.
- [ ] **Webhooks (optional).** Only if you want live dispute notifications. See [webhooks-and-disputes.md](webhooks-and-disputes.md). Sample notifications work without this. Confirm which notification address the Sandbox sends to.
- [ ] **Shared Sandbox.** Other people may use the same merchant accounts. **Reports** counts all their traffic too. Check the Sandbox for other activity, or use **Last 24 hours** and say the numbers include shared Sandbox activity.
- [ ] **Presenter passcode.** Set `DEMO_PRESENTER_PASSCODE` in `.env` if you will show **Routing rules**. Without it, that page says "Routing rules are switched off". Do not show `.env` on screen.
- [ ] **Credentials.** `.env` holds your Sandbox keys. Keep it out of any screen share.

### Rehearsal checklist

Print this page and tick each line before the session.

```
REHEARSAL: ____________________   Date: __________   Presenter: ____________

[ ] npm start runs; the console prints "Start here (demo hub): .../demo"
[ ] Readiness check: Merchant accounts, Routing set-up, Payment methods, Subscription plans and Notifications are as you expect
[ ] Start here at 1280 x 720: the promise line and stop 1 show, and stop 2 shows without scrolling past stop 1
[ ] Stop 1: device page loads; the Pay Later message appears under the menu bar (PayPal decides whether it shows)
[ ] Stop 2: device -> Add to basket -> basket: PayPal and Pay Later sit above Checkout (in view at 1280 x 720)
[ ] Stop 2: Checkout -> guest -> shipping -> payment step (stop before Place order); What's happening opens and closes
[ ] Stop 3: Run a payment: first preset loads; Check where it goes shows Goes to and a reason
[ ] Stop 3: one approved card payment completes; the proof shows "Confirmed: Braintree processed this as planned"; How this payment ran appears below it
[ ] Bank check preset: "No challenge" with the card for that result completes; "Challenge" shows the Sandbox page (or note the result)
[ ] PayPal payment completes with a Sandbox buyer (fresh approval)
[ ] PayPal outcomes: Declined by PayPal and Rejected by Braintree each checked once in this Sandbox (see sandbox test data)
[ ] Returning PayPal customer: plan bought with PayPal, then device page shows the saved PayPal account (check in rehearsal)
[ ] Recurring preset: first payment saves the card; Run next billing cycle works
[ ] Decline and rejection presets stop with a plain message and nothing approved
[ ] No merchant account preset: run button disabled, and the notice says nothing is sent to Braintree
[ ] Stop 4: Activity: the rehearsal payments appear; one row opens; actions are visible
[ ] Stop 5: Reports: Update report works for "Last 24 hours"
[ ] Disputes: Check for disputes now runs; the dispute preset's dispute appears (or after a short wait)
[ ] Disputes: Send sample notification records a sample
[ ] Full walkthrough (eight steps) opens and shows the stops' links
[ ] (If used) Apple Pay: device signed into a Sandbox tester; button appears over HTTPS in Safari
[ ] Routing rules: sign-in works with the passcode; Restore starting routing is tested and reverted
[ ] Reset demo: Clear activity history is tested; the Braintree objects are still in the Control Panel
[ ] Presenter bar: Hide bar and Show presenter bar work on the storefront; What's happening opens from the bar
[ ] Timed run of the 10-minute script: record the real times and update the estimates
[ ] Second browser tab open on localhost (console), not on a tunnel address
[ ] Control Panel open in a separate window, not on the shared screen
```

## The story in pitch order

**Start here** has a promise line, five numbered stops and a few quiet links. The five stops take about ten minutes in total. The timed script is [demo-scripts/10-minute-business-demo.md](demo-scripts/10-minute-business-demo.md). The technical version, with more depth on the same five stops, is [demo-scripts/15-minute-technical-demo.md](demo-scripts/15-minute-technical-demo.md).

Each stop below lists **Ends on**, the screen or link where the stop finishes. It matches the stop's outcome line on the hub.

The run button's label changes with the preset, for example **Run the test payment**, **Check card and pay**, **Authorise payment (capture later)** or **Run the fraud test**. Use whatever the button says.

### Stop 1. A shopper finds a phone (about 2 minutes)

**Ends on:** the storefront device page. This stop leaves the console.

**Open:** **Open a phone in the storefront** on the hub. That opens the iPhone device page (`/devices/iphone-16-pro`).

**Say:** "Every phone page shows the price, and PayPal's Pay Later message if PayPal offers it under the menu bar."

**Notice:** the Pay Later message is PayPal's own. The demo writes no Pay Later copy. If the message does not show, PayPal has not offered it for this browser, and the stop still works.

**Braintree products:** Pay Later messaging.

### Stop 2. The shopper pays (about 2.5 minutes)

**Ends on:** the storefront checkout, before Place order. This stop leaves the console.

**Open:** **Open the basket** on the hub. Add the phone to the basket first if the basket is empty: on the device page, select **Add to basket**.

**Click:** in the basket, PayPal and Pay Later sit above the **Checkout** button, so the first view has the buttons. Then select **Checkout**, **Continue as guest**, enter a shipping address (United Kingdom or Ireland), and **Continue to payment**.

**Open What's happening:** select **What's happening** in the presenter bar. The panel opens on the right and does not move the page. Follow the steps as they appear. See [What's happening](#whats-happening-storefront-drawer) below.

**Say:** "Shoppers pay on the store's own checkout, by card with a bank check, or with PayPal and Pay Later. The card details go to Braintree's secure fields, not through our server. The panel shows each step as it happens."

**Notice:** the card fields are Braintree's secure fields, and the text under them reads "Your card details are encrypted and securely processed by Braintree." Apple Pay appears in Safari on Apple devices, on a secure (HTTPS) address. On `localhost` the wallet area shows a note instead. Google Pay appears in supported browsers when it is enabled for this store. If the PayPal button's label is in another language, say that PayPal sets it. A returning PayPal customer shows the saved account on the PayPal button (see below). Check it in rehearsal.

**Do not:** place a real order. Storefront card sales use the store's own Sandbox account. They are not routed by the console's rules, and they do not appear in Activity or Disputes.

**Braintree products:** Hosted Fields, 3D Secure 2, Apple Pay, Google Pay, PayPal Checkout, Pay Later messaging, Customer vault.

### Stop 3. The payment is routed and proven (about 2.5 minutes)

**Ends on:** the result in **Run a payment**, with **How this payment ran** below it.

**Open:** **Run a payment** on the hub. It opens the home-currency one-time purchase ("<currency> one-time purchase"). In the presenter bar this is **Merchant console**, which opens Run a payment. On screens narrower than 1116 px, the link is under **Menu**.

**Click:** select **Check where it goes**. Then run the payment with the test card `4111 1111 1111 1111`, any future expiry and any 3-digit security code.

**Say:** "Every payment run from this console is routed by rule to a merchant account. The browser does not choose the account. The server does, and it checks the account Braintree returns."

**Notice:** under **Routing and proof**, **Goes to** names the account, and the reason sits under it. After payment, the proof shows **Confirmed: Braintree processed this as planned**. Then read **How this payment ran**: each step comes from Braintree's answer and the route the payment took. Nothing shows before a payment runs.

**Bank check, if this Sandbox has a bank check route:** the walkthrough's step 3 uses the euro route, because EUR is the currency whose route requires a bank check. Select the preset named "<currency> purchase with a bank check", then **Check where it goes**. In the **3D Secure 2 bank check** panel, the badge reads **Required for this payment**. Under **Bank check result to test**, choose **No challenge**, **Challenge** or **Fails**, then type the card for that result:

- **No challenge:** `4000 0000 0000 2701`
- **Challenge:** `4000 0000 0000 2503`
- **Fails:** `4000 0000 0000 2925` (fails without a challenge) or `4000 0000 0000 2370` (fails after a challenge)

Then select **Check card and pay**. If a Sandbox page asks for a code, enter `1234`.

**Fails and 2925 are different.** Choosing **Fails** always stops in the console, and nothing is sent to Braintree. Typing `4000 0000 0000 2925` with **No challenge** on an optional route (the GBP one-time preset) does reach Braintree, which rejected it in the Sandbox run. The console then shows **Different from the plan**. Mark this result **check in rehearsal**.

**Say:** "Each route sets whether a bank check is required or optional. Here it is required, so the payment waits for the bank's answer. The proof shows what Braintree returned."

**Notice:** the card you type decides the bank check, not the option above it. Do not use the standard test card here: on a bank-check route it can trigger a challenge. **Fraud chargeback liability moved to the bank** shows **Yes** only when Braintree returns that after a successful payment.

**Optional:** on an optional route, the panel can offer **Ask the bank to skip the check (low-value exemption)**. It is never offered on a required route.

**Braintree products:** Sale, multiple merchant accounts, 3D Secure 2, Hosted Fields.

**Do not:** say liability has moved unless the proof says so. Do not say the bank will approve a payment or grant an exemption.

### Stop 4. Operate and dispute (about 2 minutes)

**Ends on:** Activity, on the payment's row (operations), then Disputes if you show it.

**Open:** **Authorise now, capture later** on the hub, or the preset named "<currency> authorise now, capture later". Its subtitle reads "Holds the funds until you capture them in Activity." The hub's secondary link, **Run a chargeback dispute**, opens the dispute preset when there is one, or **Open disputes** when there is not.

**Click:** run the payment (**Authorise payment (capture later)**). When it is authorised, select **Capture this payment in Activity**.

In Activity, open the row. The actions depend on Braintree's current status: **Capture full amount**, **Partial capture**, **Void transaction**, **Settle now · Sandbox only**, **Refund remaining amount** and **Partial refund**. Each step is its own row, named for what it did (Capture, Void, Settled in Sandbox or Refund). A refunded payment's status reads **Refunded**.

For disputes, run the chargeback dispute preset ("<currency> chargeback dispute", subtitle "Settled sale, then an open Sandbox dispute"). Then open **Disputes** and select **Check for disputes now**. A dispute can take a short time to appear. If the hub says "No dispute test route in this Sandbox.", skip the dispute part.

**Say:** "A payment can be authorised now and captured later. Capture, void and refund are separate actions, and the activity log records each one. A dispute reaches us by a check with Braintree, or by a signed notification."

**Notice:** a sample is tagged **Sample** on its card and reads "Sample, not a real sale". Samples cannot be accepted or evidenced. Accept and evidence actions appear only on a case linked to a sale made in this console.

**Braintree products:** Authorisation, Capture, Refund, Void, Transaction search, Settlement batch summary, Disputes API, Webhooks.

**Do not:** claim an action worked until the page shows Braintree's result. If a row says the result is unknown, do not retry (see Recovery). Do not say notifications are live unless a fresh notification has arrived through a tunnel. "No notifications received yet." is the honest state when there is no tunnel.

### Stop 5. The numbers (about 1 minute)

**Ends on:** Reports, one report across every merchant account.

**Open:** **Open reports** on the hub (`/demo/reports?window=7d`).

**Say:** "One report covers every merchant account, grouped by account and currency. Payments from this console appear after a short search delay. Storefront sales appear here too, but not in Activity or Disputes."

**Notice:** the report counts every transaction on the merchant accounts in its window, including other people's. Under **By merchant account**, each account shows **Completed value**, **Refunded** and **Net after refunds**. Amounts are never added across currencies. Settled payments appear in a settlement batch on the next settlement date, so the day's batch list can be empty straight after a settle.

**Braintree products:** Transaction search, Settlement batch summary.

## Full walkthrough and the other scripts

**Full walkthrough (eight steps)** is a collapsed disclosure under the five stops. It holds the longer story, in order:

1. Shopper checkout in the storefront
2. Routing across merchant accounts
3. Bank check on routes that require it
4. PayPal and Pay Later in the same console
5. Recurring revenue
6. Payment operations
7. Chargeback disputes
8. Safe failure handling

Then a close on Reports. Use it when you have time, or when an audience asks about recurring billing, PayPal or declines in more depth. Each step's **Ends on** line says where the step finishes.

**Recurring billing** is not on the five stops, so the walkthrough's step 5 is the place to show it. Select **Set up recurring billing**, run the first payment (it saves the card and takes the first charge), then under **What next with this saved payment method?** select **Run next billing cycle**, then **Charge a one-time payment with this card**. Under **Sent to Braintree as**, the first payment shows as customer present and repeat cycles as merchant-initiated.

If the hub shows **Start a Braintree subscription**, or the preset "<currency> Braintree Subscription" is listed, show the difference: Braintree runs the schedule. Select **Check subscription status**. Select **Cancel subscription** only if you have rehearsed it, and confirm the prompt. The one-off charge from a saved card cannot be refunded or voided in **Activity**. Its row says so, and **Open in Sandbox Control Panel** opens it in Braintree.

**Declines** are on stop 3's second link, **Try a bank decline**, and in the walkthrough's step 8. Run the bank decline (**Run the bank decline test**), then the Braintree rejection (**Run the Braintree rejection test**), then the no merchant account preset. A decline and a rejection each stop with a plain reason, and nothing is approved. The no merchant account run button is disabled, and the notice reads "No merchant account takes this payment. Routing stops here. Nothing is sent to Braintree, so the payment cannot go to the wrong account."

**PayPal** is on the walkthrough's step 4. Select **Run a PayPal payment**, or the preset "<currency> PayPal purchase", then under **How the customer pays**, select **PayPal**. The panel shows the PayPal button and, on a one-time payment, the Pay Later button beside it, with a Pay Later message under them. Approve in the PayPal Sandbox window with a Sandbox buyer account. Each payment needs a fresh approval. Under **More options**, **Simulate the result** offers the PayPal outcomes (see [PayPal outcomes](sandbox-test-data.md#paypal-outcomes-and-pay-later)). **Check in rehearsal:** the PayPal decline (2001.00) and rejection (5001.00) amounts. Braintree's documentation does not confirm them for PayPal in this Sandbox. If Braintree approves a payment you planned to fail, the proof reads **Different from the plan**. Say so, and do not claim the decline.

**Optional, leaves the console:** the storefront's billing models at `/basic`, such as setup fee and recurring payments, or automatic top-ups. Use them only if asked. Plan and billing pages show PayPal's general Pay Later message but no Pay Later button. PayPal says "Reference Transaction and Recurring Payment integrations aren't eligible for Pay Later products."

## What's happening (storefront drawer)

**What's happening** is a presenter-only panel for the storefront. It shows the steps of a checkout as they happen, so you can say what the shopper's browser is doing.

**How to open it.** Select **What's happening** in the presenter bar, which is at the top of every storefront page. It is closed by default. The button shows whether it is open. Select **Close**, or press **Escape**, to close it; focus returns to the button. Whether it is open is remembered for the browser session.

**What it shows.** A numbered list of steps, each with a short business line and, on the **Technical** setting, the API name in muted text (for example `hostedFields.tokenize`). Each step has a small time. Steps appear only when they happen: the payment connection, the card fields, the PayPal and Pay Later buttons, the card details turned into a one-time token, the bank check result, the shopper's approval in PayPal, Braintree's answer, the order confirmation, a returning PayPal customer, and PayPal saved for future charges.

**Business and Technical.** The switch in the panel header is the same choice as the console's **Business** and **Technical** switch. Business is the default for a new session.

**Clear.** On a payment page, **Clear** empties the list. On other pages, the list is read-only and shows the last checkout.

**What it does not do.** It does not push or resize the page, and it never shows a step that did not happen. It is not for the shopper, so do not leave it open when you hand over the screen.

**Where the log starts.** The device page, the basket, the checkout payment step, a plan page and the `/basic` billing models page each start a fresh list. The order confirmation page continues the list, so the steps from the card or PayPal payment stay in view after the redirect. Other pages show the last list, read-only.

**Check in rehearsal:** open the panel on the device page, go through checkout, and confirm the steps, the Business and Technical switch and the redirect to the confirmation page.

## Returning PayPal customer

A returning PayPal customer is a shopper whose PayPal account is saved from an earlier purchase. On a device page, basket or checkout payment step, PayPal can show the saved account on its button, with a way to change the payment method within PayPal's own screen. This is Braintree's returning-customer experience. The demo sets it up on one-time pages only.

**Set-up for the presenter (buy a plan first, then a device):**

1. Open a plan (**Plans**, then a plan), and choose **PayPal**. Sign in with the PayPal Sandbox buyer and approve. This saves the PayPal account for the storefront shopper. Plan pages use the saved-payment flow, so PayPal's Pay Later button does not appear there.
2. Use the same browser session. Open a device page, select **Add to basket**, then open the basket.
3. The PayPal button shows the saved account. Check that it does. Continue to checkout only if you want to show the payment; otherwise stop there, as in stop 2.
4. Say the PayPal screen lets the buyer change the payment method. Do not promise a particular display: PayPal decides what the buyer sees.

**Check in rehearsal, every time:** the personalised PayPal button. Automated checks cannot sign in as a Sandbox buyer, so they verify the plumbing only. The live button has not been seen with a Sandbox buyer in this repository.

**What the demo does behind the scenes.** When a saved PayPal account exists for the shopper, the server marks the client token as a returning PayPal customer. It carries no account ID. On one-time pages the PayPal button then starts with Braintree's returning-customer option (`autoSetDataUserIdToken`). That option is never set on plan (Vault) pages. The narration drawer shows **Returning PayPal customer** when the option is used.

**The saved-method control on checkout payment.** The **Use saved payment method** control lists saved **cards** only, on one-time pages. A saved PayPal account appears only through the PayPal button, so the shopper does not have two ways to pay with the same PayPal account. Saved PayPal in the saved-method control stays on the plan and billing pages, where PayPal is used for future charges.

**Do not:** say the PayPal button will always show the saved account. Do not promise it for a particular buyer or amount.

## Business view and Technical view

The switch in the header has two buttons, **Business** and **Technical** (its group is labelled Detail level). **Business view** is the default. Your choice is remembered for this browser session. The storefront's **What's happening** panel uses the same choice.

- **Business view** hides account IDs, the decision trace, the request and response JSON, and the technical fraud fields (fraud tool, risk score and decision reasons). Use it for most audiences.
- **Technical view** shows merchant account IDs, the decision trace, the request the browser sent and Braintree's response (both with sensitive data removed), and the fraud tool, risk score and stored-credential value. Switch to it when an engineer asks, and switch back afterwards.

## Recovery

| What you see | What to do |
| --- | --- |
| The hub says "Merchant account discovery is unavailable", or the runner says "Braintree not reachable" | Do not run a payment. Select **Try again** in the runner, or **Reload from Braintree** on Run a payment. Open **Readiness check** to see why. The storefront still works |
| "The secure card fields could not load. Refresh the page and try again." | Refresh the page. If it fails again, check the connection and the Sandbox credentials, then try once more before you move on |
| "PayPal is not available in this browser." or "The PayPal Sandbox button could not start." | Allow pop-ups for this site, or use Chrome. Refresh and try again. If it still fails, skip PayPal and say so |
| "PayPal was closed before approval. No payment was sent." | Select PayPal again. Closing the window is safe |
| "Different from the plan" on a PayPal decline or rejection | Braintree approved a payment you planned to fail. Say so, do not retry, and check the transaction in the Sandbox Control Panel first |
| "The bank check was cancelled or did not finish. No payment was sent." | Try again with the same card |
| "The bank check passed, but you selected Fails. ..." | The console stops and no payment is sent. Use the failure test card for the result you chose, then try again |
| "Do not retry until you have checked the Braintree Sandbox Control Panel, then check the payment again." | Do not retry. Open the transaction in the Control Panel, then check the payment again |
| Nothing in **Disputes** | Select **Check for disputes now**. If there is still nothing, run the dispute preset, then check again. **Send sample notification** is an honest fallback if you label it as a sample |
| "No notifications received yet." | Say so. Do not claim live notifications. Use the sample notification if you need to show the flow |
| "Amount changed. Check where it goes again before paying." | Select **Check where it goes** again before you pay |
| Fraud test shows "Approved. No fraud review decision was returned." | Fraud Protection Advanced is probably not enabled in this Sandbox. Say so. Do not present it as a fraud decision |
| Routing rules shows "Routing rules are switched off" | The presenter passcode is not set. Set `DEMO_PRESENTER_PASSCODE` in `.env` before the session. Do not show `.env` |
| **How this payment ran** says Braintree returned a status the screen does not describe | Say so. The record is in Activity. Do not guess the result |
| **What's happening** shows no steps | Refresh the page you are on. It starts a fresh list on a payment page |

## What not to claim

- **Not production.** Everything is Sandbox test data. Do not imply a live launch, live pricing or go-live approvals.
- **Demo exchange rates are not live rates.** Preset amounts are converted at fixed demo rates. Say so if the amounts are compared with real prices.
- **Not shown live in this demo:** Klarna Pay Now (not checked for this account), iDEAL, Bancontact and BLIK (euro account needed), SEPA Direct Debit (limited pilot), Fastlane (needs provisioning), and Level 2 and Level 3 data (B2B corporate cards). Venmo, ACH Direct Debit and Account Updater are US products, and the demo does not show them. The hub lists the live-unavailable products under **Also available, and every product shown**. Do not demonstrate them.
- **Storefront sales and routing.** Storefront checkout uses the store's own account. Do not say it follows the routing rules.
- **Fraud chargeback liability.** The 3D Secure liability shift covers fraud chargebacks only. It does not cover other disputes, such as item not received or not as described. Only say it moved when the proof shows it.
- **Bank decisions.** Authentication and exemptions are the bank's decision. Do not promise that a payment will be approved or exempted.
- **Network tokens.** In Technical view, the proof panel has a "Processed with a network token" line. Do not claim network tokenisation unless it shows "Yes" in your Sandbox, and check that first.
- **Webhooks.** Do not claim reachability from configuration or from a past notification.
- **Fraud decisions.** Fraud results come from Braintree's Sandbox test cards, and the premium tools must be enabled. Do not present them as live fraud decisions.
- **Apple Pay.** Do not show a payment on a device you have not tested.
- **Pay Later.** The message and button come from PayPal. Do not write Pay Later terms, offers or eligibility, and do not promise Pay Later for a particular buyer or amount. Pay Later is not offered on saved PayPal.
- **Returning PayPal customer.** Do not promise the saved-account button until you have seen it with a Sandbox buyer.
- **Results and figures.** Do not quote conversion uplift, fee rates or interchange savings. The demo does not measure them.

## Resetting between presentations

Two things reset, and they are separate:

1. **Activity history (local only).** Open **Presenter**, then **Reset demo** on **Readiness check**. Tick "I want to clear this demo's activity history.", and select **Clear activity history**. Or, on **Activity**, open **Clear activity history**, select the button in it, and confirm the prompt. This clears the local record only. It does not change anything in Braintree.
2. **Routing (local only).** Routing changes stay until you restore them. On **Routing rules** (passcode), tick "I understand this replaces the current routing rules." and select **Restore starting routing**.

Neither reset deletes Braintree transactions, customers, saved payment methods, subscriptions or disputes. If you want those gone, delete them in the Sandbox Control Panel, or start a fresh Sandbox. A saved PayPal account for a storefront shopper stays in the Sandbox until you remove it there, so the returning-customer button may still show on the next session.

Between sessions, close any open PayPal window. On the storefront, **Hide bar** and **Show presenter bar** control the presenter bar. On a tunnel or LAN address the bar shows no console links, only the note that the console runs on the presenting computer.
