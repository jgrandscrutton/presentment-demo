# 5-minute business demo

For commercial, product and leadership audiences. The message: one Braintree integration sends every payment to the right merchant account and shows the proof, and the browser never decides where money goes.

This cut shows three proofs: routing, the bank check and operations, then Reports. Checkout, PayPal, recurring billing, disputes and declines are in the full [presenter guide](../presenter-guide.md).

This is a Sandbox demonstration. Do not present it as a production launch or a pricing proposal.

Before the audience joins, follow the rehearsal checklist in [presenter-guide.md](../presenter-guide.md). At minimum, check **Readiness check** (under **Presenter** on screens narrower than 1116 px) and run a test payment on the bank check route.

## Before you start

- Open **Start here** (`/demo`) on the presenting computer, in a tab on `localhost`.
- Keep the Braintree Sandbox Control Panel in a separate window, not on the shared screen.
- Use **Business view** (the default).
- Use test cards only from the table in the presenter notes.

## 0:00 to 0:30: Set the context

Open **Start here**. Read the eight steps, or point to them. Point to the two buttons at the top: **Open a device in the storefront** and **Run a payment**.

Say:

> One checkout, one Braintree integration. Where a payment lands is a business decision, and it is made on our side, not in the shopper's browser.

## 0:30 to 1:30: Routing across merchant accounts

Select **Run a payment** in the top menu (on screens narrower than 1116 px, under **Menu**). Select the first preset, which uses the home currency. Select **Check where it goes**.

Point to **Goes to**, and to the reason beneath it.

Say:

> This payment is going to this merchant account, and this is the rule that sends it there. The browser only said what the customer is buying.

Use the test card `4111 1111 1111 1111`, any future expiry, any 3-digit code. Select the run button.

When the proof shows **Confirmed: Braintree processed this as planned**, say:

> Braintree has returned the transaction. We checked that it landed on the account we chose.

## 1:30 to 2:30: Bank check on a route that requires it

Select the preset named "<currency> purchase with a bank check" (the currency with a route that requires a bank check; in this Sandbox that is EUR). Select **Check where it goes**.

Point to **Bank check policy**, which shows **Required**, and to the badge **Required for this payment**.

Say:

> On this route the bank check is required. The rule sits on the account, so it applies to every payment routed there.

Under **Bank check result to test**, leave **No challenge** selected. Type `4000 0000 0000 2701` in the card field, not the standard test card, because a standard card can trigger a challenge on this route. Run the payment with **Check card and pay**. If a Sandbox page asks for a code, enter `1234`.

Do not say that liability has moved to the bank unless the proof shows **Fraud chargeback liability moved to the bank** as **Yes** after a successful payment.

If there is no bank check route in this Sandbox, the hub shows no button for this step. Say that this Sandbox has no bank check route, and move on.

## 2:30 to 4:00: Operations in Activity

Select **Open this payment in Activity** from the routing result, or select **Activity** (`/demo/log`). Open the row for the payment and show the actions Braintree allows for it.

If you prepared an authorised payment before the session, open its row and capture or void it. Otherwise, point to the actions and say they depend on Braintree's current status.

Say:

> Every step is in one activity log, with the Braintree status checked live. Capture, void and refund are separate actions, and each one is recorded.

## 4:00 to 5:00: Close on Reports

Select **Open reports** (`/demo/reports?window=7d`). Select **Update report** if you need fresh numbers. Point to **By merchant account**.

Say:

> One report covers every merchant account. Payments from this console appear after a short search delay. Storefront sales show here too, but not in Activity or Disputes.

Then say:

> One checkout can make an explainable routing decision, enforce each account's controls, and verify the result, without letting the browser choose the destination.

## Only if time allows

- **Disputes** (step 7): select **Run a chargeback dispute** on the hub, then **Check for disputes now** on Disputes. Explain that accept and evidence actions appear only for a sale made in this console.
- **Declines** (step 8): select "<currency> bank decline". Say that a decline stops cleanly with a plain reason, and that nothing is approved.
- **PayPal and Pay Later** (step 4): select **Run a PayPal payment** on the hub. Point to the Pay Later button beside PayPal, and say the buyer approves in a PayPal Sandbox window. Scroll to the buttons first: at 1280 x 720 they sit below the fold.

## If something goes wrong

| Problem | What to say and do |
| --- | --- |
| The runner says "Braintree not reachable" | Do not run a payment. Say that payments pause until the gateway answers, then move to Activity or Reports, or end early |
| Card fields do not load | Refresh once. If they still do not load, skip the card step and say so |
| The bank check page does not appear | Try once more with the same card. If it still fails, say so and move on |
| A payment result is unknown | Do not retry. Say that Braintree's record is checked before anything else is attempted |
| Nothing in **Disputes** | Select **Check for disputes now**. If still nothing, say that disputes appear once a dispute exists, and move on |

## What not to say

- That the demo is live, or ready for production.
- That the amounts are real prices or current exchange rates.
- That a bank will approve, or exempt, a payment.
- That Venmo, ACH, iDEAL, SEPA or Fastlane are shown. They are not.
- That storefront sales follow the routing rules.
- Any figure for conversion, cost or savings.

## After the demo

If the next session starts in the same browser, open **Presenter**, then **Reset demo** on **Readiness check**, tick "I want to clear this demo's activity history.", and select **Clear activity history**. This clears the local activity history only. Braintree objects are unchanged.
