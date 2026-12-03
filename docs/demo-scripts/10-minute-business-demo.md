# 10-minute business demo

For commercial, product and leadership audiences. The message: one Braintree integration takes the shopper from the product page to a confirmed order, shows what each payment method and bank check does, and hands the sale to the back office, where it can be captured, refunded or reported.

The script follows the shopper's path on the storefront: product page, basket, checkout, confirmation. Then it moves to the merchant console, which is the back office after the sale. The [presenter guide](../presenter-guide.md) has the full notes, the rehearsal checklist and the recovery table. The [15-minute technical script](15-minute-technical-demo.md) covers the same path in more depth.

**Timings are estimates** until you have timed a full rehearsal. Keep the total near ten minutes by cutting the optional parts, not by skipping the proof.

This is a Sandbox demonstration. Do not present it as a production launch or a pricing proposal.

## Before the audience joins

Work through the rehearsal checklist in [presenter-guide.md](../presenter-guide.md). At minimum:

- Start the app yourself. Open the storefront (`http://localhost:3000/`) on the presenting computer, in a tab on `localhost`.
- Open **What's happening** in the presenter bar once, to check that it opens, and close it again.
- Check **Readiness check** (`/demo/preflight`, under **Presenter**), so you know which merchant accounts exist.
- Run one frictionless pass card payment and one PayPal payment before the session. Mark both **check in rehearsal** until you have seen them work in your Sandbox.
- Check whether **Pay by bank** appears on checkout. If it does not, say so and skip that part.
- Keep the Braintree Sandbox Control Panel in a separate window, not on the shared screen.
- Use **Business** view (the default).
- Use test cards only from the scenario picker or the table in [sandbox-test-data.md](../sandbox-test-data.md#test-cards).

## 0:00 to 0:30: Set the context (about 30 seconds)

Open the storefront. Read the page's Pay Later message under the menu bar. Point to the **What's happening** button in the presenter bar.

Say:

> One checkout, one Braintree integration. The shopper pays on the store's own pages, and the card details go to Braintree's secure fields, not through our server. The panel beside the page shows each step as it happens.

## 0:30 to 1:30: The product page (about 1 minute)

Open a phone, for example the iPhone. Point to the **Express checkout** label above the wallet buttons, and to PayPal's Pay Later message.

Say:

> A shopper can pay straight from here. Express checkout skips the basket and checkout steps. PayPal decides whether the Pay Later message shows.

## 1:30 to 2:00: The basket (about 30 seconds)

Select **Add to basket**, then open the basket. Point to PayPal and Pay Later above **Checkout**, so the shopper can pay in one step, or continue to checkout.

## 2:00 to 4:30: Checkout (about 2.5 minutes)

Select **Checkout**, continue as a guest, enter a shipping address and select **Continue to payment**. The stage tracker in the panel now reads **Checkout**.

Point to the card fields and to **Test card scenario**. Say:

> The card fields are Braintree's Hosted Fields. Each scenario is a real Braintree test card, so the bank's response is what changes. Here I choose one that passes the bank check.

Select **Frictionless pass**. The fields fill in. The outcome line reads "Bank check passes. Braintree authorises the payment." Select **Place order**.

When the order is confirmed, open the panel's 3D Secure step. Read the **Expected** line, then **Braintree returned**. Say:

> The store expected the bank to pass the check, and Braintree says it did. The panel shows both, and says so plainly when they differ.

If time allows, show a failure: go back to checkout, select **Challenge fail**, and read the outcome line, "Bank check fails, so the store stops before taking payment. Nothing is charged." Do not select **Place order**.

Do not place a second live order on a live site, and do not show a payment method you have not tested.

## 4:30 to 5:30: Other ways to pay (about 1 minute)

Point to the **Pay by bank** section, if it shows: iDEAL for the Netherlands, Bancontact for Belgium. Read the line "Charged in euros: €X at a demo exchange rate of Y. No real money moves." Say:

> Bank payments are in euros, at a demo rate. They do not save a card, and they are not recurring.

If the section is hidden, say that local payment methods are not enabled in this Sandbox, and move on.

Show the **PayPal** button, if time allows, and say that the buyer approves in a PayPal window.

## 5:30 to 6:00: Confirmation and the back office (about 30 seconds)

Select **Order confirmed** in the panel's last step, or the confirmation page. Select **View in the merchant console**.

Say:

> The sale is now in the back office. The merchant can act on it from here.

## 6:00 to 7:30: Activity (about 1.5 minutes)

On the Activity page, the sale reads **Storefront purchase**, with a **Storefront** tag. Open its row and show the actions Braintree allows for it: **Capture full amount**, **Partial capture**, **Void transaction**, **Refund remaining amount** or **Partial refund**. The actions depend on Braintree's current status.

Say:

> Capture, void and refund are separate actions, and each one is recorded. The log checks Braintree's status live.

## 7:30 to 8:30: Disputes and Reports (about 1 minute)

Open **Reports** (`/demo/reports?window=7d`). Point to **By merchant account**. Say:

> One report covers every merchant account, grouped by account and currency. Storefront sales appear here too. Payments can take a short time to appear.

If there is time, open **Disputes** and select **Check for disputes now**. Explain that accept and evidence actions appear only on a case linked to a sale made in this console.

## Optional, if time allows

- **Routing across merchant accounts** (**Run a payment**, under **Routing and proof**). Select the home-currency one-time purchase, then **Check where it goes**. Say that the browser does not choose the merchant account, the server does, by rule. Storefront checkout uses the store's own account, not these rules.
- **Declines.** On **Run a payment**, run the bank decline preset (one of the four lead presets). Say that a decline stops cleanly with a plain reason, and nothing is approved.
- **Returning PayPal customer** (check in rehearsal). Once a buyer has bought a plan with PayPal, a device page can show the saved PayPal account. Set-up is in the [presenter guide](../presenter-guide.md#returning-paypal-customer). Do not promise it until you have seen it in your own Sandbox.
- **Recurring plans.** On a plan page the card is saved for future charges. The console's **Run next billing cycle** charges it again. Say that the store, not the shopper, starts a repeat charge.

## What not to say

- That the demo is live, or ready for production.
- That the amounts are real prices or current exchange rates. The euro amount on pay by bank is at a demo rate.
- That a bank will approve, exempt or pass a payment. The bank decides.
- That liability has moved to the bank, unless the panel shows it.
- That storefront sales follow the routing rules.
- That PayPal will offer Pay Later to a particular buyer. PayPal decides.
- That bank payments are available to every shopper, or on every Sandbox.
- Any figure for conversion, cost or savings.

## If something goes wrong

| Problem | What to say and do |
| --- | --- |
| "Payment scripts could not load" | Refresh once. If it still fails, say so and move to the console |
| Card fields do not load | Refresh once. If they still do not load, use PayPal or skip the card step and say so |
| "Card authentication was not completed" | Say that the bank check did not pass, and the store stops. Try once more with the same card, then move on |
| A payment result is unknown | Do not retry. Say that Braintree's record is checked before anything else is attempted |
| **They differ** in the 3D Secure step | Say that Braintree returned something other than the expected result, and the store followed Braintree |
| Nothing in **Disputes** | Select **Check for disputes now**. If still nothing, say that disputes appear once a dispute exists, and move on |
| The panel shows no steps | Refresh the page and try again. If it stays empty, skip the panel and say so |

## After the demo

If the next session starts in the same browser, open **Presenter**, then **Reset demo** on **Readiness check**, tick "I want to clear this demo's activity history.", and select **Clear activity history**. This clears the local activity history only. Braintree objects are unchanged.
