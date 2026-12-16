# 10-minute business demo

For commercial, product and leadership audiences. The message: one Braintree integration takes the shopper from the product page to a confirmed order, shows what each payment method and bank check does, and gives the merchant a back office after the sale, where payments can be captured, refunded and reported.

The script follows the shopper's path on the storefront: product page, basket, checkout, confirmation. Then it moves to the merchant console, opened from the header menu in a new tab. The [presenter guide](../presenter-guide.md) has the full notes, the rehearsal checklist and the recovery table. The [15-minute technical script](15-minute-technical-demo.md) covers the same path in more depth.

**Timings are estimates** until you have timed a full rehearsal. Keep the total near ten minutes by cutting the optional parts, not by skipping the proof.

This is a Sandbox demonstration. Do not present it as a production launch or a pricing proposal.

## Before the audience joins

Work through the rehearsal checklist in [presenter-guide.md](../presenter-guide.md). At minimum:

- Start the app yourself. Open the storefront (`http://localhost:3000/`) on the presenting computer, in a tab on `localhost`.
- Set the customer switcher in the header to **Guest**, and check that it reads **Guest**.
- Make sure the first switch to **Returning customer** has already been done in rehearsal, so the saved card is ready.
- Open **What's happening** from the storefront header once, to check that it opens, and close it again.
- Check **Readiness check** (`/demo/preflight`, from the **Merchant console** menu, under **Presenter**), so you know which merchant accounts exist.
- Run one frictionless pass card payment and one PayPal payment before the session. Mark both **check in rehearsal** until you have seen them work in your Sandbox.
- Check whether **Pay by bank** appears on checkout. If it does not, say so and skip that part.
- Keep the Braintree Sandbox Control Panel in a separate window, not on the shared screen.
- Use test cards only from the table in [sandbox-test-data.md](../sandbox-test-data.md#test-cards). Type them into the card fields yourself.

## 0:00 to 0:30: Set the context (about 30 seconds)

Open the storefront. Point to the customer switcher in the header, which reads **Guest**, and to the Pay Later banner under the hero (if PayPal shows it; check in rehearsal).

Say:

> One checkout, one Braintree integration. The shopper pays on the store's own pages, and the card details go to Braintree's secure fields, not through our server. The **What's happening** drawer lists each step as it happens.

## 0:30 to 1:30: The product page (about 1 minute)

Open a phone, for example the iPhone. Point to the Pay Later message under the price (if PayPal shows it; check in rehearsal), and to the **Express checkout** label above the wallet buttons.

Say:

> A shopper can pay straight from here. Express checkout skips the basket and checkout steps. PayPal decides whether the Pay Later message shows.

## 1:30 to 2:00: The basket (about 30 seconds)

Select **Add to basket**, then open the basket. Point to the Pay Later message under the Total (if PayPal shows it; check in rehearsal), above **Checkout**. The PayPal and Pay Later buttons sit just below **Checkout**, so the shopper can pay in one step, or continue to checkout.

## 2:00 to 4:30: Checkout and the customer (about 2.5 minutes)

Select **Checkout**, continue as a guest, enter a shipping address and select **Continue to payment**.

Point to the card fields. Say:

> The card fields are Braintree's Hosted Fields. Each test card gives the bank a different response, so the bank's answer is what changes.

Type `4000 0000 0000 2701` with expiry `01/29` and any three digits. Select **Place order**. The drawer's 3D Secure step reads **Bank check passed**. Say:

> The bank confirmed the shopper, so fraud liability moved to the bank.

If time allows, show a failure: go back to checkout, type `4000 0000 0000 2370`, and read the result. Say that the store stops and nothing is charged. Do not select **Place order** for a fail card.

Then show the customer. Select the customer switcher in the header and choose **Returning customer**. Say:

> The same store can serve a returning customer, with a saved card and no need to type it again. The saved card is checked with 3D Secure, as a new card would be.

Open **Checkout** again. A returning customer goes straight to payment. Show **Pay £X with Visa ··2701** in the first payment panel, and stop there. Do not place a second order on a live site, and do not show a payment method you have not tested.

## 4:30 to 5:30: Other ways to pay (about 1 minute)

Point to the **Pay by bank** section, if it shows: iDEAL for the Netherlands, Bancontact for Belgium. Read the line "Charged in euros: €X at a demo exchange rate of Y. No real money moves." Say:

> Bank payments are in euros, at a demo rate. They do not save a card, and they are not recurring.

If the section is hidden, say that local payment methods are not enabled in this Sandbox, and move on.

Show the **PayPal** button, if time allows, and say that the buyer approves in a PayPal window.

## 5:30 to 6:00: Confirmation and the back office (about 30 seconds)

Show the confirmation page and the **Order confirmed** step in the drawer. The page shows an order reference, **Order reference MC-** and 8 characters. It is the start of the order ID the store sends to Braintree with the sale.

Say:

> The order is confirmed. The back office is in the header, and it opens in a new tab.

To find this sale in the console, open **Reports** later in the session. In the **Payments** list, which is most recent first, look for the store's merchant account with the same amount and time, once it has appeared. Storefront sales are in Reports, not in **Activity**.

## 6:00 to 7:30: Run a payment and Activity (about 1.5 minutes)

Open the **Merchant console** menu and select **Run a payment**. It opens in the console tab. Select the home-currency one-time purchase.

Say:

> Every payment from the console is routed by rule to a merchant account. The browser does not choose the account, and the server checks the account Braintree returns.

Select **Run the test payment**. Under **Routing and proof**, read the **Goes to** account and the reason line under it. The reason is the server's text, with the account name left off. Then read **Confirmed: Braintree processed this as planned** when it appears.

Open **Activity** from the same menu. The payment is listed. Open its row and show the actions Braintree allows for its status: **Capture full amount**, **Partial capture**, **Void transaction** or **Refund remaining amount**.

Say:

> Capture, void and refund are separate actions, and each one is recorded. The log checks Braintree's status live.

## 7:30 to 8:30: Reports, and Disputes if time allows (about 1 minute)

Open **Reports** from the menu. Point to **By merchant account**, then to the **Payments** list. The storefront sale appears there after a short delay. Say:

> One report covers every merchant account, grouped by account and currency. Payments can take a short time to appear.

If there is time, open **Disputes** and select **Check for disputes now**. Explain that accept and evidence actions appear only on a case linked to a sale made from this console. The chargeback dispute preset on **Run a payment** creates one to show.

## Optional, if time allows

- **Declines.** On **Run a payment**, run the bank decline preset (under **More payment types**, unless this Sandbox shows it as a lead preset). Say that a decline stops cleanly with a plain reason, and nothing is approved.
- **Returning PayPal customer** (check in rehearsal). Once a buyer has bought a plan with PayPal, a device page can show the saved PayPal account. Set-up is in the [presenter guide](../presenter-guide.md#returning-paypal-customer). Do not promise it until you have seen it in your own Sandbox.
- **Recurring plans.** On a plan page the card is saved for future charges. On **Run a payment**, the recurring preset's **Run next billing cycle** charges it again. Say that the store, not the shopper, starts a repeat charge.

## What not to say

- That the demo is live, or ready for production.
- That the amounts are real prices or current exchange rates. The euro amount on pay by bank is at a demo rate.
- That a bank will approve, exempt or pass a payment. The bank decides.
- That liability has moved to the bank, unless the drawer shows it.
- That storefront sales can be captured, refunded or voided from the console, or that they follow the routing rules.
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
| Nothing in **Disputes** | Run the chargeback dispute preset from **Run a payment**, then select **Check for disputes now**. If still nothing, say that disputes appear once a dispute exists, and move on |
| The drawer shows no steps | Refresh the page and try again. If it stays empty, skip the drawer and say so |

## After the demo

Set the customer switcher back to **Guest** before the next shopper.

If the next session starts in the same browser, open **Presenter**, then **Reset demo** in the console header menu, tick "I want to clear this demo's activity history.", and select **Clear activity history**. This clears the local activity history only. Braintree objects are unchanged.
