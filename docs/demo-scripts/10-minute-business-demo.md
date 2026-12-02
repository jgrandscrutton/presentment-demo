# 10-minute business demo

For commercial, product and leadership audiences. The message: one Braintree integration sends each payment to the right merchant account and shows the proof, and the shopper's browser never decides where money goes.

This script follows the five stops on **Start here** (`/demo`). The eight-step walkthrough, the 15-minute technical script and the full presenter notes are linked from the [presenter guide](../presenter-guide.md).

**Timings are estimates** until you have timed a full rehearsal. Keep the total near ten minutes by cutting the optional parts, not by skipping the proof.

This is a Sandbox demonstration. Do not present it as a production launch or a pricing proposal.

## Before the audience joins

Work through the rehearsal checklist in [presenter-guide.md](../presenter-guide.md). At minimum:

- Start the app yourself (`npm start`). Open **Start here** (`/demo`) on the presenting computer, in a tab on `localhost`.
- Check **Readiness check** (under **Presenter**) so you know which merchant accounts and routes exist.
- Run one bank check payment (stop 3's euro route) and one PayPal payment before the session. Mark both **check in rehearsal** until you have seen them work in your Sandbox.
- Sign in to the storefront once in a second tab, and check the **What's happening** button appears in the presenter bar.
- Keep the Braintree Sandbox Control Panel in a separate window, not on the shared screen.
- Use **Business** detail level (the default).
- Use test cards only from the table in [sandbox-test-data.md](../sandbox-test-data.md).

## 0:00 to 0:30: Set the context (about 30 seconds)

Open **Start here**. Read the promise line, "Every payment routed to the right merchant account, with proof.", then point to the five stops.

Say:

> One checkout, one Braintree integration. Where a payment lands is a business decision, made on our side, not in the shopper's browser.

## 0:30 to 2:30: Stop 1 and stop 2, the shopper (about 2 minutes)

Select **Open a phone in the storefront**. Show the device page and its Pay Later message under the menu bar. Say that PayPal decides whether the message shows.

Select **Add to basket**, then **Open the basket**. Point to PayPal and Pay Later above the **Checkout** button. At 1280 x 720 they sit in view with one device in the basket.

Open **What's happening** in the presenter bar. It is a panel that stays beside the page and does not move it. Select **Checkout**, then continue as a guest and enter a shipping address. The panel lists the steps as they happen: the card fields loading, and the card details turned into a one-time token by Braintree. Stop before **Place order**.

Say:

> The shopper pays on the store's own checkout. The card details go straight to Braintree's secure fields, not through our server. The panel shows each step as it happens.

Do not place a real order. Storefront card sales use the store's own Sandbox account, and they are not routed by the console's rules.

Then select **Merchant console** in the presenter bar to return to the console.

## 2:30 to 5:00: Stop 3, routed and proven (about 2.5 minutes)

On **Start here**, select **Run a payment** on stop 3. It opens the home-currency one-time purchase. Select **Check where it goes**.

Point to **Goes to**, and to the reason beneath it.

Say:

> This payment goes to this merchant account, and this is the rule that sends it there. The browser only said what the customer is buying.

Use the test card `4111 1111 1111 1111`, any future expiry and any 3-digit code. Select the run button.

When the proof shows **Confirmed: Braintree processed this as planned**, scroll to **How this payment ran**. Read two or three steps aloud: the details, the one-time token, the account the rule chose, and Braintree's answer. Say:

> Each step comes from Braintree's answer, not from our plan. If Braintree had answered differently, this panel would say so.

Then on a bank check route, if your Sandbox has one: select the preset named "<currency> purchase with a bank check" (in this Sandbox, EUR). Under **Bank check result to test**, leave **No challenge** selected and type `4000 0000 0000 2701`, not the standard test card. Run the payment with **Check card and pay**. If a Sandbox page asks for a code, enter `1234`.

Point to **Bank check policy**, which shows **Required**.

Do not say that liability has moved to the bank unless the proof shows **Fraud chargeback liability moved to the bank** as **Yes** after a successful payment.

If there is no bank check route in this Sandbox, stop 3 offers the same routing story with the home-currency purchase only. Say that this Sandbox has no bank check route, and move on.

## 5:00 to 7:00: Stop 4, operate and dispute (about 2 minutes)

Select **Authorise now, capture later** on stop 4, or open the preset named "<currency> authorise now, capture later". Run it. When it is authorised, select **Capture this payment in Activity**, or open **Activity** (`/demo/log`).

In Activity, open the payment's row and show the actions Braintree allows for it. The actions depend on Braintree's current status.

Say:

> Capture, void and refund are separate actions, and each one is recorded. The log checks Braintree's status live.

Then, only if time allows, select **Run a chargeback dispute** (or **Open disputes**). Select **Check for disputes now**. Explain that accept and evidence actions appear only on a case linked to a sale made in this console.

## 7:00 to 8:00: Stop 5, the numbers (about 1 minute)

Select **Open reports** on stop 5 (`/demo/reports?window=7d`). Point to **By merchant account**.

Say:

> One report covers every merchant account, grouped by account and currency. Payments from this console appear after a short search delay. Storefront sales appear here too, but not in Activity or Disputes.

## Optional, if time allows

- **Declines** (the walkthrough's step 8): select **Try a bank decline** on stop 3. Say that a decline stops cleanly with a plain reason, and that nothing is approved.
- **PayPal and Pay Later**: select **Run a PayPal payment** from the walkthrough (**Full walkthrough (eight steps)**, step 4). Point to the Pay Later button beside PayPal and say the buyer approves in a PayPal Sandbox window. Scroll to the buttons first. Check the PayPal decline and rejection amounts in rehearsal before you show them.
- **Returning PayPal customer** (check in rehearsal): the storefront can show a saved PayPal account on a device page once a buyer has bought a plan with PayPal. Set-up is in the [presenter guide](../presenter-guide.md#returning-paypal-customer). Do not promise it until you have seen it in your own Sandbox with the Sandbox buyer.

## Questions

Close with the questions block on **Start here**, if the audience asks:

- **Readiness check** shows the merchant accounts and routes before you present.
- **Routing rules** shows which merchant account each payment type uses. Changing a rule needs the presenter passcode.
- **Also available, and every product shown** lists the Braintree products this demo does not show live, and the status of each.

## If something goes wrong

| Problem | What to say and do |
| --- | --- |
| The runner says "Braintree not reachable" | Do not run a payment. Say that payments pause until the gateway answers, then move to Activity or Reports, or end early |
| Card fields do not load | Refresh once. If they still do not load, skip the card step and say so |
| The bank check page does not appear | Try once more with the same card. If it still fails, say so and move on |
| A payment result is unknown | Do not retry. Say that Braintree's record is checked before anything else is attempted |
| Nothing in **Disputes** | Select **Check for disputes now**. If still nothing, say that disputes appear once a dispute exists, and move on |
| **What's happening** shows no steps on the storefront | Refresh the basket or device page and try again. If it stays empty, skip the panel and say so |

## What not to say

- That the demo is live, or ready for production.
- That the amounts are real prices or current exchange rates.
- That a bank will approve, or exempt, a payment.
- That Venmo, ACH, iDEAL, SEPA or Fastlane are shown. They are not.
- That storefront sales follow the routing rules.
- That PayPal will offer Pay Later to a particular buyer. PayPal decides.
- Any figure for conversion, cost or savings.

## After the demo

If the next session starts in the same browser, open **Presenter**, then **Reset demo** on **Readiness check**, tick "I want to clear this demo's activity history.", and select **Clear activity history**. This clears the local activity history only. Braintree objects are unchanged.
