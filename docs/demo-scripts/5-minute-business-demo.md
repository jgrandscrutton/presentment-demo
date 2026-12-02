# 5-minute business demo

For commercial, product and leadership audiences. The message: one Braintree integration sends every payment to the right merchant account and shows the proof, and the browser never decides where money goes.

This is a Sandbox demonstration. Do not present it as a production launch or a pricing proposal.

Before the audience joins, follow the rehearsal checklist in [presenter-guide.md](../presenter-guide.md). At minimum: **Readiness check** (under **Presenter** on narrow screens) shows the accounts you need, and you have a PayPal Sandbox buyer ready if you will show PayPal.

## Before you start

- Open **Start here** (`/demo`) on the presenting computer, in a tab on `localhost`.
- Open the storefront in another tab only if you will show it.
- Keep the Braintree Sandbox Control Panel in a separate window, not on the shared screen.
- Use **Business view** (the default).

## 0:00 to 0:30: Set the context

Open **Start here**. Point to the two buttons at the top of the page: **Open the storefront** and **Run a payment**.

Say:

> One checkout, one Braintree integration. Where a payment lands is a business decision, and it is made on our side, not in the shopper's browser.

## 0:30 to 1:30: Run a payment

Select **Run a payment** in the top navigation (on screens narrower than 1116 px, under **Menu**). Select the first preset, which uses the home currency. Select **Check where it goes**.

Point to **Goes to**, and to the reason beneath it.

Say:

> The payment is going to this merchant account, and this is the rule that sends it there. The browser only said what the customer is buying.

Select the run button (for example **Check card and pay**). Use the test card `4111 1111 1111 1111`, any future expiry, any 3-digit code.

When **Braintree confirmed the account** appears, say:

> Braintree has returned the transaction. We checked that it landed on the account we chose.

## 1:30 to 2:30: Strong customer authentication as policy

Select the preset named "<currency> purchase with 3D Secure". Select **Check where it goes**.

Point to **Bank check policy**, which shows **Required**.

Say:

> In this market the bank check is required for this account. The rule sits on the account, so it applies to every payment routed there.

Run the payment with **No challenge** selected. If you have rehearsed it, choose **Challenge** and follow the Sandbox page.

Do not say that liability has moved to the bank unless the panel shows **Fraud chargeback liability moved to the bank** after a successful payment.

## 2:30 to 3:30: PayPal through Braintree

Select the preset "<currency> PayPal purchase". Select **PayPal** under **How the customer pays**, then approve the payment in the PayPal Sandbox window with a Sandbox buyer.

Say:

> PayPal goes through the same Braintree account. It sits in the same reporting and refund process as a card payment.

## 3:30 to 4:15: Recurring and reuse

Select the preset "<currency> recurring billing". Run the first payment, which saves the card.

When the saved-payment panel appears, select **Charge a one-time payment with this card**.

Read the checkout status line above the payment buttons, under the card fields. (The saved-payment panel has its own line with similar wording.) Then say the matching line. In this demo's default set-up, GBP one-time and recurring payments both use the UK Store account, so expect the first line:

- If it stays on the same account ("One saved card, one merchant account: the one-off charge also went to …"), say:

  > One saved card, one merchant account, one customer record. The one-off purchase went to the same account, because the rules name it for both.

- If the follow-up lands on a different account ("One saved card, two merchant accounts: the one-off charge went to …"), say:

  > One saved card, two merchant accounts, one customer record. The recurring charges and the one-off purchase go to the accounts their rules name.

- If the screen only says "One-off charge taken on …", say only: "The one-off charge went to the account the rules name."

## 4:15 to 4:45: Operations and reporting

Select **Activity** (`/demo/log`). Open a payment row and show the actions available to it.

Select **Reports**, then **Update report**. Point to **By merchant account**.

Say:

> Every step is in one activity log, with the Braintree status checked live. The report shows payments across every merchant account.

## 4:45 to 5:00: Close

Say:

> One checkout can make an explainable routing decision, enforce each account's controls, and verify the result, without letting the browser choose the destination.

## Only if time allows

- **Disputes** (`/demo/disputes`): select **Check for disputes now**. Explain that a dispute is linked to a sale made in this demo before any action is offered.
- **Declines**: select "<currency> bank decline". Say that a decline stops cleanly with a plain reason, and that it is not shown as an approved payment.

## If something goes wrong

| Problem | What to say and do |
| --- | --- |
| The runner says "Braintree not reachable" | Do not run a payment. Say that payments pause until the gateway answers, then move to Activity or Reports, or end early |
| Card fields do not load | Refresh once. If they still do not load, skip the card step and say so |
| PayPal window does not open | Say PayPal will be shown in the full demo, and move on |
| A payment result is unknown | Do not retry. Say that Braintree's record is checked before anything else is attempted |
| Nothing in **Disputes** | Select **Check for disputes now**. If still nothing, say that disputes appear once a dispute exists, and move on |

## What not to say

- That the demo is live, or ready for production.
- That the amounts are real prices or current exchange rates.
- That a bank will approve, or exempt, a payment.
- That Venmo, ACH, iDEAL, SEPA or Fastlane are shown. They are not.
- Any figure for conversion, cost or savings.

## After the demo

If the next session starts in the same browser, open **Presenter**, then **Reset demo** on **Readiness check**, tick the box and select **Clear activity history**. This clears the local activity history only. Braintree objects are unchanged.
