# Presenter guide

This guide is for Braintree sales people and solution engineers presenting the Merchant & Co. demo. It follows the story on **Start here** (`/demo`), in the same order. The timed scripts are in [demo-scripts/](demo-scripts/).

The demo runs on the Braintree Sandbox. Everything on screen is test data, and no real money moves.

## Before the day

### Sandbox setup checklist

Complete these in the Braintree Sandbox Control Panel before the first session. Open the gear icon to reach **Account Settings** and the other settings named below.

- [ ] **Merchant accounts for each currency.** The usual set-up is a GBP account (the UK Store, also the gateway's default account), an EUR account (the EU Store) and two USD accounts (one for one-time payments, one for subscriptions). Merchant account IDs differ in every Sandbox. Check the accounts on **Readiness check**. **Routing rules** only chooses which active account takes each currency and payment type. It cannot create accounts.
- [ ] **Subscription plans.** The **Braintree Subscription** preset appears only if a plan exists in a currency with a recurring route that does not require a bank check. Create the plan in the Control Panel, then check **Subscription plan coverage** on the Readiness check.
- [ ] **PayPal linked to the Sandbox.** PayPal and Pay Later need a linked PayPal sandbox. Have a PayPal Sandbox buyer account ready and signed in on the presenting computer's browser.
- [ ] **Pay Later.** The storefront shows Pay Later messages on the home, device, cart and checkout pages. Eligibility depends on the buyer's country and is not documented for the Sandbox. Check it in rehearsal.
- [ ] **Fraud Protection Advanced.** Turn on **Premium Fraud Management Tools** (gear icon, then **Fraud Management**). Only needed for the fraud presets. Enable one premium tool at a time.
- [ ] **Google Pay.** Turn on Google Pay (gear icon, then **Account Settings**, then **Payment Methods**).
- [ ] **Apple Pay.** Register the tunnel domain under **Apple Pay Options**, then **Web Domains (Safari)**. See [presenting-over-https.md](presenting-over-https.md). Skip this if you will not show Apple Pay.
- [ ] **Webhooks (optional).** Only if you want live dispute notifications. See [webhooks-and-disputes.md](webhooks-and-disputes.md). Sample notifications work without this.
- [ ] **Presenter passcode.** Set `DEMO_PRESENTER_PASSCODE` in `.env` if you will show **Routing rules**. Without it, that page says "Routing rules are switched off". Do not show `.env` on screen.
- [ ] **Credentials.** `.env` holds your Sandbox keys. Keep it out of any screen share.

### Rehearsal checklist

Print this page and tick each line before the session.

```
REHEARSAL: ____________________   Date: __________   Presenter: ____________

[ ] npm start runs; the console prints "Start here (demo hub): .../demo"
[ ] /demo/preflight: Merchant accounts = Ready; accounts listed with the expected currencies
[ ] /demo/preflight: Subscription plan coverage shows the plans you intend to use
[ ] /demo/preflight: Routing set-up = "Your routing rules are in use" (or "Automatic routing only")
[ ] /demo/preflight: no "Review account warnings" item you cannot explain
[ ] Storefront: device page loads; PayPal and Pay Later messages appear
[ ] Storefront: devices -> product -> basket -> checkout reaches the payment step
[ ] Run a payment: first preset loads; "Check where it goes" shows an account and reason
[ ] One approved card payment completes; "Braintree confirmed the account" appears
[ ] Bank check (EUR, required): preview shows "Required for this payment"; "No challenge" completes
[ ] Bank check "Challenge": the Sandbox challenge page appears and completes (or note the result)
[ ] PayPal one-time payment completes with a Sandbox buyer (fresh approval)
[ ] Recurring preset: first payment saves the card; "Run next billing cycle" works
[ ] Decline and rejection presets stop with the expected message (not "approved")
[ ] Unsupported currency preset says "No merchant account takes this currency" and sends nothing
[ ] Activity: the rehearsal payments appear; one row opens; actions are visible
[ ] Reports: "Update report" works for "Last 24 hours"
[ ] Disputes: "Check for disputes now" runs; the dispute preset's dispute appears (or shows after a short wait)
[ ] Disputes: "Send sample notification" records a labelled sample
[ ] (If used) Tunnel to WEBHOOK_PORT works; a fresh notification appears under "Notifications from Braintree" on Readiness check
[ ] (If used) Apple Pay: device signed into a sandbox tester; button appears over HTTPS
[ ] Routing rules: sign-in works with the passcode; "Restore starting routing" is tested and reverted
[ ] Reset demo: "Clear activity history" tested; the Braintree objects are still there in the Control Panel
[ ] Presenter bar: "Hide bar" / "Show presenter bar" works on the storefront
[ ] Second browser tab open on localhost (console), not on a tunnel address
[ ] Control Panel open in a separate window, not on the shared screen
```

## The story in pitch order

Each step matches a card on **Start here**. Timings add up to about 28 minutes. For a shorter version, use the timed scripts.

Button and link labels are as they appear on screen. The run button's label changes with the preset (for example **Check card and pay**, **Check card and authorise**, or **Run the test payment**), so use whatever the button says.

### 1. Shopper checkout in the storefront (about 3 minutes)

**Open:** Start here, then **Open a device in the storefront**. That opens the iPhone device page (`/devices/iphone-16-pro`). Or go to `/`.

**Click:** **Add to basket** on the device page, **Basket**, **Checkout**, **Continue as guest**, enter a shipping address, **Continue to payment**.

**Say:** "A shopper can pay by card, Apple Pay, Google Pay or PayPal on one page. Card details go into Braintree's secure fields, and card payments are checked for authentication before the money moves."

**Notice:** the card fields are Braintree's, not ours. The text under them reads "Your card details are encrypted and securely processed by Braintree." Apple Pay appears only on an HTTPS page and an Apple device that can pay. Google Pay needs a browser that supports it.

**Braintree products:** Hosted Fields, 3D Secure 2, Apple Pay, Google Pay, PayPal Checkout, Pay Later messaging, Customer vault.

**Do not:** place a real order. The storefront is Sandbox only. Stop at the payment step unless you are showing a completed payment.

### 2. Routing across merchant accounts (about 4 minutes)

**Open:** **Run a payment** in the top navigation (`/demo/payments`). On screens narrower than 1116 px the links sit under **Menu**.

**Click:** the first preset in **Choose a payment**. It is listed first because it uses the home currency. Its name follows the pattern "<currency> one-time purchase". Then select **Check where it goes**.

**Say:** "Every payment goes to the right merchant account for its currency and payment type. The browser does not choose the account. The server does, and it checks the account Braintree returns."

**Notice:** under **Routing and proof**, the "Goes to" box names the account, and the reason sits under it. Then select the run button (for example **Check card and pay**) and use the test card, `4111 1111 1111 1111`, with any future expiry and any 3-digit security code. After success, the **Braintree confirmed the account** panel appears.

**Technical view:** switch to **Technical** (in the header, under **Detail level**) only if asked. It shows the merchant account ID and the decision trace.

**Braintree products:** multiple merchant accounts, Sale.

### 3. Strong Customer Authentication with 3D Secure 2 (about 4 minutes)

**Open:** the preset named "<currency> purchase with 3D Secure". It is on the route that requires the bank check (EUR in this build).

**Click:** **Check where it goes**. In the **3D Secure 2 bank check** panel, leave **No challenge** selected, then run the payment.

**Say:** "Each account's routing rules set whether card authentication is required or optional. Here it is required, so the payment cannot be sent until the bank check passes. The result comes back from Braintree."

**Notice:** the panel's badge reads **Required for this payment**, and the line under it says "The payment only goes ahead if the bank confirms the customer." The **Bank check policy** row under **Routing and proof** shows **Required**. The Authentication Insight line inside the panel, above the result choices, says whether Braintree expects PSD2 authentication, when Braintree reports it. After a successful payment, **Fraud chargeback liability moved to the bank** shows **Yes** only if Braintree returned that. Until then it shows a dash.

**Optional:** for a challenge, choose **Challenge** and follow the Sandbox page exactly as it appears. Use the card in the panel (`4000 0000 0000 2503`).

**Braintree products:** 3D Secure 2, Hosted Fields.

**Do not:** say the liability has shifted unless the proof says so. Do not say the bank will approve a payment. On an optional route the panel can offer **Ask the bank to skip the check (low-value exemption)**. For EUR it appears only for amounts under 30 EUR. For other currencies it appears at any amount, because no limit is listed in this demo, and the bank decides. It is never offered on a required route.

### 4. PayPal through Braintree (about 3 minutes)

**Open:** Start here, then **Open PayPal in the storefront**. That opens a device page. Show the Pay Later message under the price, then the PayPal Checkout button in the payment options.

**Click:** back in **Run a payment**, the preset "<currency> PayPal purchase". In **How the customer pays**, select **PayPal**. Then approve the payment in the PayPal Sandbox window with a Sandbox buyer account.

**Say:** "PayPal runs through Braintree, so a PayPal payment sits in the same merchant account, reporting and refund process as a card payment."

**Notice:** the PayPal window is Sandbox PayPal. Merchant & Co. does not see the buyer's sign-in details. Each payment needs a fresh approval.

**Braintree products:** PayPal Checkout, Pay Later messaging.

**Do not:** reuse an earlier PayPal approval. If the console says "That PayPal approval belongs to an earlier check", check the payment again and approve in the new PayPal window.

### 5. Recurring revenue (about 4 minutes)

**Open:** **Run a payment**.

**Click:** the preset "<currency> recurring billing". Choose **Recurring billing** if it is not already selected. Run the first payment, which saves the card and takes the first charge.

When the saved-payment panel appears, select **Run next billing cycle**. Then select **Charge a one-time payment with this card**. That one-off charge is routed by its own rule, using the same saved card.

If the "<currency> Braintree Subscription" preset is listed, show the difference: Braintree runs the schedule. Use **Check subscription status**. Select **Cancel subscription** only if you have rehearsed it, and confirm the prompt.

**Say:** "This server runs the billing schedule, and the card is saved once for reuse. Braintree can run the schedule instead. Either way, the customer and the saved card sit on one record."

**Notice:** the checkout status line above the payment buttons, under the card fields. The saved-payment panel has its own line with similar wording. The checkout line reads "One saved card, two merchant accounts: the one-off charge went to …" when the follow-up lands on a different account, "One saved card, one merchant account: the one-off charge also went to …" when it stays on the same account, and "One-off charge taken on …" when the two accounts cannot be compared. Say the matching line from the 5-minute script. The **Sent to Braintree as** line shows how each charge was sent: the first payment as customer present, and repeat cycles as merchant-initiated.

**Braintree products:** Customer vault, Subscriptions. The different-account wording appears only when a preset charges the saved card on a different account.

**Do not:** start a subscription you have not rehearsed. The subscription preset needs a plan.

### 6. Payment operations (about 3 minutes)

**Open:** **Activity** (`/demo/log`).

**Click:** a payment row to open it. Show the actions: **Capture full amount**, **Partial capture**, **Void transaction**, **Settle now · Sandbox only**, **Refund remaining amount**, **Partial refund**. Use **Apply filters** to narrow the list.

Then open **Reports**. Under **Show payments from**, choose **Last 24 hours** or **Last 7 days**, and select **Update report**. Point to **By merchant account**. **Refunded** and **Net after refunds** sit beside each account's **Completed value**. The **Payments** list below it shows each payment attempt, and the settlement batches for today are listed at the bottom.

**Say:** "Authorise, capture, refund and void from one activity log. Each step is recorded, and Braintree's status is checked live. In the Sandbox, the log can also settle a sale on demand. The report shows payments across every merchant account."

**Notice:** the actions offered depend on the payment's current status, so not every button shows for every row. **Settle now · Sandbox only** is a Sandbox-only shortcut. For card payments the console makes one capture, which can be partial.

**Braintree products:** Authorisation, Capture, Refund, Void, Transaction search, Settlement batch summary.

**Do not:** claim an action worked until the page shows Braintree's result. A row that says the outcome is unknown means do not retry (see Recovery).

### 7. Disputes and webhooks (about 3 minutes)

**Open:** **Disputes** (`/demo/disputes`).

**Click:** **Check for disputes now**. Run the dispute preset first if no dispute exists yet: "<currency> chargeback dispute" (the first currency with an optional bank check route, which is usually GBP), then wait a moment and check again.

If you need to explain signed notifications, choose **Dispute opened** under **Sample type**, then select **Send sample notification**.

**Say:** "A dispute reaches us in one of two ways: Braintree sends a signed notification, or we ask Braintree directly. Either way, we only offer actions for a sale this demo made."

**Notice:** a sample is tagged **Sample** on its card. In **Technical view**, each dispute also shows its source: "Found with the Disputes API", "Signed webhook", or "Sample (signed locally by the Braintree SDK)". Samples cannot be accepted or evidenced.

**Optional:** to act on a dispute, select **Accept dispute**, or **Add text evidence** with `compelling_evidence`, then **Finalise evidence**. Accept and finalise ask you to confirm.

**Braintree products:** Disputes API, Webhooks.

**Do not:** say notifications are live unless a fresh notification has arrived through a tunnel. "No notifications received yet" is the honest state when there is no tunnel.

### 8. Safe failure handling (about 2 minutes)

**Open:** **Run a payment**.

**Click:** "<currency> bank decline" (simulated outcome: **Declined by the bank**), then "<currency> Braintree rejection" (simulated outcome: **Rejected by Braintree**). Then select the unsupported currency preset, "<currency> not supported" (its subtitle starts "No merchant account takes this currency").

**Say:** "A decline, a gateway rejection and an unsupported currency each stop with a plain reason. The customer and the merchant both know what happened, and nothing reaches the wrong account."

**Notice:** the decline and rejection use fixed Sandbox trigger amounts (2001.00 and 5001.00 in two-decimal currencies), and the console labels them as test amounts. The unsupported route shows "Nothing will be sent to Braintree, because no merchant account takes this payment."

**Braintree products:** Sale.

**Do not:** present a decline or rejection as an approved payment. The console does not do that, and neither should you.

### 9. Billing models in the storefront (about 2 minutes)

**Open:** Start here, then **Open billing models**. Or go to `/basic?type=subscription`.

**Click:** the **Billing model** list. Its options are:

- Subscription · fixed payments
- Usage billing · variable payments
- Automatic top-ups
- Installments · fixed number of payments
- Setup fee and recurring payments

**Say:** "The same billing platform handles subscriptions, usage-based billing, instalments, a setup fee with recurring payments, and automatic top-ups. The customer sees each one as a plain choice."

**Notice:** the page asks for the amount, frequency and consent, and says "I authorize saving my payment method and the future charges described above." That consent sits with the customer.

**Braintree products:** Subscriptions, Customer vault.

**Do not:** complete a billing agreement in front of the audience unless you have rehearsed it.

## Business view and Technical view

The switch in the header has two buttons, **Business** and **Technical** (its group is labelled Detail level). **Business view** is the default. Your choice is remembered in this browser.

- **Business view** hides account IDs, the decision trace, the request and response JSON, and the technical fraud fields (fraud tool, risk score and decision reasons). Use it for most audiences.
- **Technical view** shows merchant account IDs, the decision trace, the request the browser sent and Braintree's response (both with sensitive data removed), and the fraud tool, risk score and stored-credential value. Switch to it when an engineer asks, and switch back afterwards.

## Recovery

| What you see | What to do |
| --- | --- |
| The hub says "Merchant account discovery is unavailable", or the runner says "Braintree not reachable" | Do not run a payment. Select **Try again** in the runner, or **Reload from Braintree** on Run a payment. Open **Readiness check** to see why. The storefront still works, so you can continue with it |
| "The secure card fields could not load. Refresh the page and try again." | Refresh the page. If it fails again, check the connection and the Sandbox credentials, then try once more before you move on |
| "PayPal is not available in this browser." or "The PayPal Sandbox button could not start." | Allow pop-ups for this site, or use Chrome. Refresh and try again. If it still fails, skip PayPal and say so |
| PayPal window closed | "PayPal was closed before approval. No payment was sent." Select the PayPal option again. Closing the window is safe |
| Bank check challenge window | Follow the Sandbox page as it appears. If it is cancelled, the console says "The bank check was cancelled or did not finish. No payment was sent." Try again with the same card |
| "The bank check passed, but you selected Fails. ..." | The console stops and no payment is sent. Use the failure test card shown above, then try again |
| Result unknown ("Do not retry until you have checked the Braintree Sandbox Control Panel") | Do not retry. Open the transaction in the Control Panel (the console links to it), then check the payment again |
| Nothing in **Disputes** | Select **Check for disputes now**. If there is still nothing, you may not have made a sale in this demo yet. Run the dispute preset, then check again. **Send sample notification** is an honest fallback if you label it as a sample |
| "No notifications received yet." | Say so. Do not claim live notifications. Use the sample notification if you need to show the flow |
| "Amount changed. Check where it goes again before paying." | Select **Check where it goes** again before you pay |
| Fraud screening shows nothing | The preset needs Fraud Protection Advanced enabled. Check the Control Panel setting, then check the payment again |

## What not to claim

- **Not production.** Everything is Sandbox test data. Do not imply a live launch, live pricing or go-live approvals.
- **Demo exchange rates are not live rates.** Preset amounts are converted at fixed demo rates. Say so if the amounts are compared with real prices.
- **Not shown in this demo:** Venmo (US merchants, USD only), ACH Direct Debit (US), iDEAL, Bancontact and BLIK (local methods), SEPA Direct Debit (limited pilot), Fastlane (needs provisioning), Account Updater (US-centric) and Level 2 and Level 3 data (B2B corporate cards). The hub lists these as "Also available with Braintree". Do not demonstrate them.
- **Fraud chargeback liability.** The 3D Secure liability shift covers fraud chargebacks only. It does not cover other disputes, such as item not received or not as described. Only say it moved when the proof shows it.
- **Bank decisions.** Authentication and exemptions are the bank's decision. Do not promise that a payment will be approved or exempted.
- **Network tokens.** In Technical view, the proof panel has a "Processed with a network token" line. Do not claim network tokenisation unless it shows "Yes" in your Sandbox, and check that first.
- **Webhooks.** Do not claim reachability from configuration or from a past notification.
- **Fraud decisions.** Fraud results come from Braintree's Sandbox test cards, and the premium tools must be enabled. Do not present them as live fraud decisions.
- **Apple Pay.** Do not show a payment on a device you have not tested.
- **Results and figures.** Do not quote conversion uplift, fee rates or interchange savings. The demo does not measure them.

## Resetting between presentations

Two things reset, and they are separate:

1. **Activity history (local only).** Open **Presenter**, then **Reset demo** on **Readiness check**, tick "I want to clear this demo's activity history.", and select **Clear activity history**. Or, on **Activity**, open **Clear activity history**, select the button in it, and confirm the prompt. This clears the local record only. It does not change anything in Braintree.
2. **Routing (local only).** Routing changes stay until you restore them. On **Routing rules** (passcode), tick "I understand this replaces the current routing rules." and select **Restore starting routing**.

Neither reset deletes Braintree transactions, customers, saved payment methods, subscriptions or disputes. If you want those gone, delete them in the Sandbox Control Panel, or start a fresh Sandbox.

Between sessions, close any open PayPal window. On the storefront, **Hide bar** and **Show presenter bar** control the presenter bar. On a tunnel or LAN address the bar shows no console links, only the note that the console runs on the presenting computer.
