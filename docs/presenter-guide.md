# Presenter guide

This guide is for Braintree sales people and solution engineers presenting the Merchant & Co. demo. It follows the story on **Start here** (`/demo`): eight numbered steps, in order, then a close on **Reports**. Each step opens the screen that shows it. The timed scripts are in [demo-scripts/](demo-scripts/).

The demo runs on the Braintree Sandbox. Everything on screen is test data, and no real money moves.

Labels in this guide are the ones on screen. Where a label depends on the preset, the guide says so. Preset names follow the currencies discovered in your Sandbox, so "the home currency" means whichever currency your Sandbox uses for its main account.

## Before the day

### Sandbox set-up checklist

Complete these in the Braintree Sandbox Control Panel before the first session. The gear icon opens **Account Settings** and the other settings named below.

- [ ] **Merchant accounts.** Have an active account for each currency you will show, with one default account. Account IDs differ in every Sandbox. Check them on **Readiness check**. Routing rules only choose which active account takes each currency and payment type. They cannot create accounts.
- [ ] **Bank check cards.** Step 3 needs a route that requires a bank check. Check that the bank check test cards work and that the Sandbox challenge page loads. If no route requires a bank check, step 3 shows a note and no button.
- [ ] **PayPal.** Have a PayPal Sandbox buyer account ready and signed in on the presenting computer's browser. The console shows only the PayPal and Pay Later buttons. The Pay Later label can still appear in another language, and that label comes from PayPal. Check it in rehearsal.
- [ ] **Pay Later.** Every storefront page can show a slim Pay Later message from PayPal, under the menu bar. The home page has its own banner instead. The Pay Later button sits beside PayPal on the device, basket and checkout pages, only when PayPal says it is eligible for the buyer. PayPal's eligibility for Sandbox buyers is not documented, so check it in rehearsal.
- [ ] **Subscription plans (optional).** The **Braintree Subscription** preset appears only if a plan exists in a currency with a recurring route. Check **Subscription plan coverage** on **Readiness check**.
- [ ] **Fraud Protection Advanced (optional).** Turn on **Premium Fraud Management Tools** (gear icon, then **Fraud Management**). Enable one premium tool at a time. Only the two fraud presets need it. If you do not enable it, skip those two presets.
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
[ ] Storefront: device page loads; the Pay Later message appears under the menu bar (PayPal decides whether it shows)
[ ] Storefront: device -> Add to basket -> Basket -> Checkout -> payment step (stop before Place order)
[ ] Run a payment: first preset loads; Check where it goes shows Goes to and a reason
[ ] One approved card payment completes; the proof shows "Confirmed: Braintree processed this as planned"
[ ] Bank check preset: "No challenge" with the card for that result completes; "Challenge" shows the Sandbox page (or note the result)
[ ] PayPal payment completes with a Sandbox buyer (fresh approval)
[ ] PayPal outcomes: Declined by PayPal and Rejected by Braintree each checked once in this Sandbox (see sandbox test data)
[ ] Recurring preset: first payment saves the card; Run next billing cycle works
[ ] Decline and rejection presets stop with a plain message and nothing approved
[ ] No merchant account preset: run button disabled, and the notice says nothing is sent to Braintree
[ ] Activity: the rehearsal payments appear; one row opens; actions are visible
[ ] Reports: Update report works for "Last 24 hours"
[ ] Disputes: Check for disputes now runs; the dispute preset's dispute appears (or after a short wait)
[ ] Disputes: Send sample notification records a sample
[ ] (If used) Apple Pay: device signed into a Sandbox tester; button appears over HTTPS in Safari
[ ] Routing rules: sign-in works with the passcode; Restore starting routing is tested and reverted
[ ] Reset demo: Clear activity history is tested; the Braintree objects are still in the Control Panel
[ ] Presenter bar: Hide bar and Show presenter bar work on the storefront
[ ] Second browser tab open on localhost (console), not on a tunnel address
[ ] Control Panel open in a separate window, not on the shared screen
```

## The story in pitch order

The hub has eight steps and a close. The steps take about 24 minutes in total. For shorter versions, use the [timed scripts](demo-scripts/).

The run button's label changes with the preset, for example **Run the test payment**, **Check card and pay**, **Authorise payment (capture later)** or **Run the fraud test**. Use whatever the button says.

Each step below lists **Ends on**, the screen or link where the step finishes. It matches the line on the hub.

### 1. Shopper checkout in the storefront (about 3 minutes)

**Ends on:** the storefront checkout, before Place order. This step leaves the console.

**Open:** Start here, then **Open a device in the storefront**. That opens the iPhone device page (`/devices/iphone-16-pro`). It is the primary button on the hub.

**Click:** **Add to basket**, then the basket icon at the top right (it has no visible text, so say "the basket"), **Checkout**, **Continue as guest**, enter a shipping address, **Continue to payment**.

**Say:** "Shoppers pay on the store's own checkout, by card or PayPal. Every page can show a Pay Later message from PayPal, and the device, basket and checkout pages offer a Pay Later button beside PayPal. Wallets appear where the device and browser allow."

**Notice:** on a 1280 x 720 screen the PayPal and Pay Later buttons sit just below the fold, so scroll to them. The card fields are Braintree's secure fields. The text under them reads "Your card details are encrypted and securely processed by Braintree." Apple Pay appears in Safari on Apple devices, on a secure (HTTPS) address. On `localhost` the wallet area shows a note instead of an Apple Pay button. Google Pay appears in supported browsers when it is enabled for this store. The Pay Later message and button are PayPal's own, and the demo writes no Pay Later copy. If the button's label is in another language, say that PayPal sets it.

**Do not:** place a real order. Storefront card sales use the store's own Sandbox account. They are not routed by the console's rules, and they do not appear in Activity or Disputes.

**Braintree products:** Hosted Fields, 3D Secure 2, Apple Pay, Google Pay, PayPal Checkout, Pay Later messaging, Customer vault.

### 2. Routing across merchant accounts (about 3 minutes)

**Ends on:** Activity, on the payment's row.

**Open:** **Run a payment** in the top menu (on screens narrower than 1116 px, under **Menu**). In the presenter bar this is **Merchant console**, which opens Run a payment.

**Click:** the first preset under **Choose a payment**. It uses the home currency and is named "<currency> one-time purchase". Select **Check where it goes**. Then run the payment with the test card `4111 1111 1111 1111`, any future expiry and any 3-digit security code.

**Say:** "Every payment run from this console is routed by rule to a merchant account. The browser does not choose the account. The server does, and it checks the account Braintree returns."

**Notice:** under **Routing and proof**, **Goes to** names the account, and the reason sits under it. After payment, the proof shows **Confirmed: Braintree processed this as planned**. Then select **Open this payment in Activity**.

**Technical view:** only if asked. It shows the merchant account ID and the decision trace.

**Braintree products:** multiple merchant accounts, Sale.

### 3. Bank check on routes that require it (about 3 minutes)

**Ends on:** Activity, on the payment's row, when the bank check passes. If the hub shows no button for this step, this Sandbox has no bank check route. Say so and skip to step 4.

**Open:** **Run a payment with a bank check** on the hub, or the preset named "<currency> purchase with a bank check". Its subtitle reads "Strong Customer Authentication (3D Secure 2)". In this Sandbox the hub's step 3 uses the euro route, because EUR is the currency whose route requires a bank check. Say the payment is in euros.

**Click:** select **Check where it goes**. In the **3D Secure 2 bank check** panel, the badge reads **Required for this payment**. Under **Bank check result to test**, choose **No challenge**, **Challenge** or **Fails**. Then type the card for that result:

- **No challenge:** `4000 0000 0000 2701`
- **Challenge:** `4000 0000 0000 2503`
- **Fails:** `4000 0000 0000 2925` (fails without a challenge) or `4000 0000 0000 2370` (fails after a challenge)

Then select **Check card and pay**. If a Sandbox page asks for a code, enter `1234`.

**Fails and 2925 are different.** Choosing **Fails** always stops in the console, and nothing is sent to Braintree. Typing `4000 0000 0000 2925` with **No challenge** on an optional route (the GBP one-time preset) does reach Braintree, which rejected it in the Sandbox run. The console then shows **Different from the plan**. Mark this result **check in rehearsal**.

**Say:** "Each route sets whether a bank check is required or optional. Here it is required, so the payment waits for the bank's answer. The proof shows what Braintree returned."

**Notice:** the card you type decides the bank check, not the option above it. Do not use the standard test card here: on a bank-check route it can trigger a challenge. Under **Routing and proof**, **Bank check policy** shows **Required**. **Fraud chargeback liability moved to the bank** shows **Yes** only when Braintree returns that after a successful payment.

**Optional:** on an optional route, the panel can offer **Ask the bank to skip the check (low-value exemption)**. Where a currency has a listed limit, the option appears only for amounts under it. Otherwise no limit is listed, and the bank decides. It is never offered on a required route.

**Braintree products:** 3D Secure 2, Hosted Fields.

**Do not:** say liability has moved unless the proof says so. Do not say the bank will approve a payment or grant an exemption.

### 4. PayPal and Pay Later in the same console (about 3 minutes)

**Ends on:** Activity, on the payment's row.

**Open:** **Run a PayPal payment** on the hub, or the preset named "<currency> PayPal purchase" on Run a payment. If the hub shows a note instead, there is no PayPal route in this Sandbox. Show the Pay Later message on the storefront device page from step 1 instead.

**Click:** under **How the customer pays**, select **PayPal**. On a 1280 x 720 screen the PayPal panel is below the fold, so scroll to it. The panel shows the PayPal button and, on a one-time payment, the Pay Later button beside it, with a Pay Later message under them. Approve the payment in the PayPal Sandbox window with a Sandbox buyer account.

**Say:** "The buyer approves the payment in a PayPal Sandbox window, with Pay Later beside PayPal. The result is routed like a card payment."

**Notice:** the PayPal window is Sandbox PayPal, and Merchant & Co. does not see the buyer's sign-in details. Each payment needs a fresh approval. The console asks PayPal for UK labels in the Sandbox only. The Pay Later message and button are PayPal's own. Saved PayPal (the recurring preset) does not offer Pay Later.

**Check in rehearsal:** under **More options**, **Simulate the result** offers **Approved**, **Declined by PayPal** and **Rejected by Braintree**. Run the decline and the rejection once in your Sandbox before you present them. Braintree's documentation does not confirm either amount for PayPal in this Sandbox. A mocked-flow probe matched the rejection as documented, but that is not this browser flow, and nothing confirms the PayPal decline yet. If Braintree approves a payment you planned to fail, the proof reads **Different from the plan**. Say so, and do not claim the decline. See [PayPal outcomes and Pay Later](sandbox-test-data.md#paypal-outcomes-and-pay-later).

**Braintree products:** PayPal Checkout, Pay Later messaging.

**Do not:** reuse an earlier approval. If the console says "That PayPal approval belongs to an earlier check", check the payment again and approve in the new PayPal window. If the window closes, the console says "PayPal was closed before approval. No payment was sent." Do not write Pay Later offers or terms of your own.

### 5. Recurring revenue (about 3 minutes)

**Ends on:** the recurring actions on Run a payment. Activity is not offered here.

**Open:** **Set up recurring billing** on the hub, or the preset named "<currency> recurring billing".

**Click:** run the first payment. The button saves the card and takes the first charge (for example **Check card, save it and take first payment**). Then, under **What next with this saved payment method?**, select **Run next billing cycle**, then **Charge a one-time payment with this card**.

**Optional, Braintree Subscription:** if the hub shows **Start a Braintree subscription**, or the preset "<currency> Braintree Subscription" is listed, show the difference: Braintree runs the schedule. Select **Check subscription status**. Select **Cancel subscription** only if you have rehearsed it, and confirm the prompt. These controls stay on the page for this session, so do them before you reload. After a cancel, the page offers **Run a payment**.

**Optional, leaves the console:** the storefront's billing models at `/basic`, such as setup fee and recurring payments, or automatic top-ups. Use them only if asked. The plan and billing pages show PayPal's general Pay Later message but no Pay Later button. PayPal says "Reference Transaction and Recurring Payment integrations aren't eligible for Pay Later products."

**Say:** "The customer agrees once. The business then charges the saved card again on its own schedule, without the customer present."

**Notice:** the checkout status line under the card fields says where the one-off charge went. It reads "One saved card, one merchant account: the one-off charge also went to …" or "One saved card, two merchant accounts: the one-off charge went to …". If the accounts cannot be compared, it reads "One-off charge taken on …". Under **Sent to Braintree as**, the first payment shows as customer present and repeat cycles as merchant-initiated.

The one-off charge from the saved card cannot be refunded or voided in **Activity**. Its row says so, and **Open in Sandbox Control Panel** opens it in Braintree, where the refund or void is made. Show that only if asked.

**Braintree products:** Customer vault, Subscriptions.

**Do not:** start a subscription you have not rehearsed. The subscription preset needs a plan.

### 6. Payment operations (about 3 minutes)

**Ends on:** Activity, ready to capture.

**Open:** **Authorise now, capture later** on the hub, or the preset named "<currency> authorise now, capture later". Its subtitle reads "Holds the funds until you capture them in Activity."

**Click:** run the payment (**Authorise payment (capture later)**). When it is authorised, select **Capture this payment in Activity**.

In Activity, open the row. The actions depend on Braintree's current status: **Capture full amount**, **Partial capture**, **Void transaction**, **Settle now · Sandbox only**, **Refund remaining amount** and **Partial refund**. Each step is its own row, named for what it did (Capture, Void, Settled in Sandbox or Refund). A refunded payment's status reads **Refunded**.

Then select **Open reports** and go to **Reports**. Under **Show payments from**, choose **Last 24 hours** or **Last 7 days**, and select **Update report**. Point to **By merchant account**: each account shows **Completed value**, **Refunded** and **Net after refunds**. Amounts are never added across currencies.

**Say:** "A payment can be authorised now and captured later. Capture, void and refund are separate actions, and the activity log records each one."

**Notice:** settled payments appear in a settlement batch on the next settlement date. So the day's batch list can be empty straight after a settle.

**Braintree products:** Authorisation, Capture, Refund, Void, Transaction search, Settlement batch summary.

**Do not:** claim an action worked until the page shows Braintree's result. If a row says the result is unknown, do not retry (see Recovery).

### 7. Chargeback disputes (about 3 minutes)

**Ends on:** Disputes.

**Open:** **Run a chargeback dispute** on the hub, or the preset named "<currency> chargeback dispute" (subtitle: "Settled sale, then an open Sandbox dispute"). If the hub says "No dispute test route in this Sandbox.", skip this step.

**Click:** run the preset. Then go to **Disputes** (**Open disputes**) and select **Check for disputes now**. A dispute can take a short time to appear, so you may need to check again.

**Say:** "A dispute reaches us in one of two ways: Braintree sends a signed notification, or we ask Braintree directly. Accept and evidence actions appear only on a case linked to a sale made in this console."

**Notice:** a sample is tagged **Sample** on its card and reads "Sample, not a real sale". Samples cannot be accepted or evidenced. The check "reads your recent sales and changes nothing in Braintree."

**Optional:** select **Accept dispute**, or **Add text evidence** (for example `compelling_evidence`). **Finalise evidence** unlocks after you add text evidence. Accept and finalise ask you to confirm.

**Braintree products:** Disputes API, Webhooks.

**Do not:** say notifications are live unless a fresh notification has arrived through a tunnel. "No notifications received yet." is the honest state when there is no tunnel.

### 8. Safe failure handling (about 2 minutes)

**Ends on:** the result in Run a payment, with **Run the approved purchase** as the next step.

**Open:** **Try a declined payment** on the hub, which opens the "<currency> bank decline" preset. The runner also has "<currency> Braintree rejection" and "<currency> no merchant account".

**Click:** run the bank decline (**Run the bank decline test**). Then run the Braintree rejection (**Run the Braintree rejection test**). Then select the no merchant account preset.

**Say:** "A bank decline and a Braintree rejection each stop with a plain reason, and nothing is approved. The runner also stops an unsupported currency before anything is sent."

**Notice:** the decline and rejection use fixed Sandbox trigger amounts (2001.00 and 5001.00 in two-decimal currencies), and the console labels them as test amounts. For the no merchant account preset, the run button is disabled, and the notice reads "No merchant account takes this payment. Routing stops here. Nothing is sent to Braintree, so the payment cannot go to the wrong account." It links to **Run the approved purchase** and **Readiness check**.

If a failed result offers **Open this payment in Activity**, Braintree recorded it. Use **Run the approved purchase** to carry on.

**Optional, fraud tests:** the two fraud presets come last and are marked optional. They need Fraud Protection Advanced. Without it, Braintree may approve them, and the proof says so: it reports a different result from the plan, or that no fraud decision came back.

**Braintree products:** Sale.

**Do not:** present a decline or rejection as an approved payment.

### Close: Reports (about 1 minute)

**Ends on:** Reports, one report across every merchant account.

**Open:** **Open reports** on the hub close line (`/demo/reports?window=7d`).

**Say:** "One report covers every merchant account, grouped by account and currency. Payments from this console appear after a short search delay. Storefront sales appear here too, but not in Activity or Disputes."

**Notice:** the report counts every transaction on the merchant accounts in its window, including other people's. Use **Open the activity log** to go back to Activity.

## Business view and Technical view

The switch in the header has two buttons, **Business** and **Technical** (its group is labelled Detail level). **Business view** is the default. Your choice is remembered in this browser.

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

## What not to claim

- **Not production.** Everything is Sandbox test data. Do not imply a live launch, live pricing or go-live approvals.
- **Demo exchange rates are not live rates.** Preset amounts are converted at fixed demo rates. Say so if the amounts are compared with real prices.
- **Not shown in this demo:** Venmo (US merchants, USD only), ACH Direct Debit (US), iDEAL, Bancontact and BLIK (local methods), SEPA Direct Debit (limited pilot), Fastlane (needs provisioning), Account Updater (US-centric) and Level 2 and Level 3 data (B2B corporate cards). The hub lists these under **All Braintree products in this demo**, as "Also available with Braintree". Do not demonstrate them.
- **Storefront sales and routing.** Storefront checkout uses the store's own account. Do not say it follows the routing rules.
- **Fraud chargeback liability.** The 3D Secure liability shift covers fraud chargebacks only. It does not cover other disputes, such as item not received or not as described. Only say it moved when the proof shows it.
- **Bank decisions.** Authentication and exemptions are the bank's decision. Do not promise that a payment will be approved or exempted.
- **Network tokens.** In Technical view, the proof panel has a "Processed with a network token" line. Do not claim network tokenisation unless it shows "Yes" in your Sandbox, and check that first.
- **Webhooks.** Do not claim reachability from configuration or from a past notification.
- **Fraud decisions.** Fraud results come from Braintree's Sandbox test cards, and the premium tools must be enabled. Do not present them as live fraud decisions.
- **Apple Pay.** Do not show a payment on a device you have not tested.
- **Pay Later.** The message and button come from PayPal. Do not write Pay Later terms, offers or eligibility, and do not promise Pay Later for a particular buyer or amount. Pay Later is not offered on saved PayPal.
- **Results and figures.** Do not quote conversion uplift, fee rates or interchange savings. The demo does not measure them.

## Resetting between presentations

Two things reset, and they are separate:

1. **Activity history (local only).** Open **Presenter**, then **Reset demo** on **Readiness check**. Tick "I want to clear this demo's activity history.", and select **Clear activity history**. Or, on **Activity**, open **Clear activity history**, select the button in it, and confirm the prompt. This clears the local record only. It does not change anything in Braintree.
2. **Routing (local only).** Routing changes stay until you restore them. On **Routing rules** (passcode), tick "I understand this replaces the current routing rules." and select **Restore starting routing**.

Neither reset deletes Braintree transactions, customers, saved payment methods, subscriptions or disputes. If you want those gone, delete them in the Sandbox Control Panel, or start a fresh Sandbox.

Between sessions, close any open PayPal window. On the storefront, **Hide bar** and **Show presenter bar** control the presenter bar. On a tunnel or LAN address the bar shows no console links, only the note that the console runs on the presenting computer.
