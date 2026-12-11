# Sandbox test data: presenter quick reference

Use these values only with the Braintree Sandbox. They are Braintree test data, not real cards or credentials.

Labels below are as shown on screen. "Technical only" means the detail shows only when **Detail level** is set to **Technical**. "Check in rehearsal" means the value is either not confirmed by Braintree's documentation, or depends on how your Sandbox is set up. Confirm it before you present.

## Before a live session

- **Bank check cards.** Check that the 3D Secure settings on the merchant accounts used by the storefront and the console work. The cards `4000 0000 0000 2701` and `4000 0000 0000 2503` must succeed, and the Sandbox "Purchase Authentication" page must load. Type each of the four storefront bank check cards into checkout once (see [Bank check cards on the storefront](#bank-check-cards-on-the-storefront)).
- **Returning customer.** The first switch to **Returning customer** in the storefront header creates a Sandbox customer, with the test card `4000 0000 0000 2701` saved to it. Do the first switch in rehearsal, not in front of the audience. Later switches reuse the same customer. The saved card stays in the Sandbox until you remove it in the Control Panel.
- **PayPal.** Have a PayPal Sandbox buyer account ready for the approval window. In rehearsal, run the PayPal decline and rejection once each, and check the Pay Later label.
- **Local payment methods (iDEAL and Bancontact).** Check that the Sandbox has local payment methods enabled, and that the storefront's merchant accounts include an active EUR account. Without both, the **Pay by bank** section stays hidden on checkout. Braintree's notes say local payment methods cannot be vaulted or used for recurring charges. Check in rehearsal, because this Sandbox's setting is not confirmed in this repository.
- **Apple Pay and Google Pay.** Apple Pay needs Safari on an Apple device over HTTPS. Google Pay needs enabling in the Sandbox. See [presenting-over-https.md](presenting-over-https.md).
- **Returning PayPal customer (check in rehearsal).** Use the same Sandbox buyer. Buy a plan with PayPal on the storefront first, which saves the PayPal account, then open a device page in the same browser session. The PayPal button should show the saved account. Automated checks cannot sign in as a Sandbox buyer, so this button has not been seen live from this repository. See [Returning PayPal customer](presenter-guide.md#returning-paypal-customer).
- **Disputes.** Run the chargeback dispute preset early, so the dispute is in the inbox before you need it.
- **Reports.** Other people's traffic on the same merchant accounts is included in the numbers. Settled sales appear in the batch for the next settlement date, not straight away.

## Test cards

| Use | Card number | Expiry | Security code | Where it appears |
| --- | --- | --- | --- | --- |
| Standard card | 4111 1111 1111 1111 | Any future date | Any 3 digits | Run a payment, above the card fields. Not for **No challenge** on a bank-check route (see below) |
| Dispute | 4023 8984 9398 8028 | Any future date | Any 3 digits | Run a payment, when the **chargeback dispute** preset is selected |
| Bank check: no challenge | 4000 0000 0000 2701 | 01/29 | Any 3 digits | 3D Secure 2 bank check panel (default) |
| Bank check: challenge | 4000 0000 0000 2503 | 01/29 | Any 3 digits | 3D Secure 2 bank check panel |
| Bank check: fails without a challenge | 4000 0000 0000 2925 | 01/29 | Any 3 digits | 3D Secure 2 bank check panel and presenter notes |
| Bank check: fails after a challenge | 4000 0000 0000 2370 | 01/29 | Any 3 digits | Presenter notes |

The four bank check cards (2701, 2503, 2370 and 2925) are also the storefront's bank check cards. Type them into the card fields on checkout. The storefront does not fill them in for you. See [Bank check cards on the storefront](#bank-check-cards-on-the-storefront).

Notes:

- **Standard card on a bank-check route.** For **No challenge** on a bank-check route, type `4000 0000 0000 2701`. The standard card `4111 1111 1111 1111` can trigger a bank challenge on that route.
- **The card you type decides the bank check.** The 3D Secure 2 bank check panel shows the card to type for the result you chose. Choosing a different result does not change the card in the fields. Copy the new number (**Copy card number**) and type it in.
- **Bank check challenge.** If a Sandbox page asks for a code, enter `1234`. The console does not say what to enter in the bank's challenge window. Follow the page as it appears.
- The dispute card is submitted without 3D Secure. The chargeback dispute preset appears only for a currency whose one-time route has optional bank checks.
- If you choose **Fails** but Braintree authenticates the card in the fields, the console stops with "The bank check passed, but you selected Fails. Use the failure test card shown above, then try again. No payment was sent."
- Any 3-digit security code works with the standard, dispute and bank check cards.
- **Bank check failures:** `4000 0000 0000 2925` is a failure with no challenge, and `4000 0000 0000 2370` is a failure after a challenge. Braintree's 3D Secure testing page lists both. Use expiry month 01 with the year three years after the current year (01/29 in 2026).
- **Fails and 2925 are different.** Choosing **Fails** always stops in the console, and nothing is sent to Braintree. Typing `4000 0000 0000 2925` with **No challenge** on an optional route (for example the GBP one-time preset) does reach Braintree, which rejected it in the Sandbox run. The console then shows **Different from the plan**. Check this result in rehearsal.

### Other card values

These are not used by a preset, but you can type them into the card fields in the runner.

| Use | Card number | What to expect | Check in rehearsal |
| --- | --- | --- | --- |
| Authentication Insight: Irish-issued card | 4023 4900 0000 0008 | Braintree returns `psd2` (PSD2 strong customer authentication applies) for an EEA acquirer | Yes. The result depends on the route's merchant account, so test on the EUR route |
| Authentication Insight: US-issued card | 4012 0000 3333 0620 | Braintree returns `unregulated` | Yes |
| Fraud screening: review | 4111 1400 0000 0002 | If Braintree returns a fraud screening result, it shows in Technical view under **Routing and proof** as **Fraud screening** | Yes. Needs Fraud Protection Advanced in the Sandbox to return a decision |
| Fraud screening: rejection | 4000 1111 1111 1511 | As above | Yes. Needs Fraud Protection Advanced in the Sandbox to return a decision |
| Basic fraud tools: security code | Enter `200` in the security code field | Security code check shows `N` | Yes. Basic fraud tools only, and a fraud response only when AVS and CVV rules are enabled in the Sandbox |
| Basic fraud tools: postal code | Enter `20000` as the postcode | Postal code check shows `N` | Yes. Basic fraud tools only, and a fraud response only when AVS and CVV rules are enabled in the Sandbox |

The Authentication Insight line appears in the **3D Secure 2 bank check** panel, above the test result choices. It reads:

- `psd2`: "Braintree expects this payment to fall under PSD2 strong customer authentication, so the bank check is needed."
- `unregulated`: "Braintree does not expect this payment to fall under any strong customer authentication rules."
- `unavailable`: "Braintree could not tell whether strong customer authentication rules apply to this payment."

## Bank check cards on the storefront

On checkout, the presenter types one of these cards into the card fields. The expiry is `01/29`, and any three digits work as the security code (`123` is used below). The storefront does not fill the fields in.

| Card number | Name | Bank page | What the store does |
| --- | --- | --- | --- |
| 4000 0000 0000 2701 | Frictionless pass | No bank page | The bank check passes. The payment goes ahead. |
| 4000 0000 0000 2503 | Challenge pass | Asks for code `1234` | The bank check passes. The payment goes ahead. |
| 4000 0000 0000 2370 | Challenge fail | Asks for code `1234`, then fails | The bank check does not pass. The payment is not sent, and nothing is charged. |
| 4000 0000 0000 2925 | Frictionless fail | No bank page | The bank check does not pass. The payment is not sent, and nothing is charged. |

- **What the drawer shows.** The 3D Secure step reads **Bank check passed** (fraud liability moved to the bank) or **Bank check did not pass**. It does not show an expected result beside Braintree's result.
- **The store's rule.** If liability does not shift to the bank, the store stops with "Card authentication was not completed. Please try again." A failing card stops before any payment is sent.
- **Saved card.** The returning customer's saved card is `4000 0000 0000 2701`, so the saved-card payment passes the bank check. In Express checkout on the device page, the basket and the payment step it is offered as **Pay £X with Visa ··2701** once the amount is known.
- **Check in rehearsal:** that each card gives the result in the table, including the Sandbox challenge page for 2503 and 2370.

## Trigger amounts

Sandbox trigger amounts make a payment fail in a fixed, predictable way. They are not converted prices.

| Outcome | Two-decimal currency (for example GBP, EUR) | Zero-decimal currency (for example JPY) | Option in **Simulate the result** |
| --- | --- | --- | --- |
| Declined by the bank (cards) or Declined by PayPal (PayPal) | 2001.00 | 2001 | Declined by the bank, or Declined by PayPal with PayPal selected |
| Rejected by Braintree (cards and PayPal) | 5001.00 | 5001 | Rejected by Braintree |

- The home currency has a **bank decline** preset, which uses the fixed trigger amount. Its subtitle says "fixed Sandbox trigger amount". The other outcomes are chosen with **Simulate the result** on the payment form.
- **Simulate the result** sets the outcome. A trigger outcome needs its exact trigger amount, and the console refuses any other amount.
- On **Run a payment**, the note "This amount triggers a fixed Braintree Sandbox test result. It is not a converted price." appears under the amount, in Technical only.
- Braintree's testing reference documents 2000.00 to 2999.99 as processor declines, and 5001.00 as a gateway rejection (application incomplete). The two-decimal amounts above fall in those ranges.
- **Check in rehearsal:** the zero-decimal forms (2001 and 5001 for JPY). That reference does not cover them.

## Amounts you can type

| Item | Range |
| --- | --- |
| Two-decimal currencies (for example GBP, EUR, USD) | 0.01 to 1999.99 |
| Zero-decimal currencies (for example JPY) | 1 to 1999, whole numbers only |
| Preset amounts (approved demo payments) | Converted from GBP 10.00 to 17.99 at fixed demo rates. These are illustrative demo rates, not live exchange rates |

## Merchant accounts and routes

The console reads the routes from the connected Sandbox at start-up, and again when you select **Refresh merchant account details** on the **Readiness check**. The table below shows the routes the presenting team's set-up uses. Your labels and policies may differ, and merchant account IDs differ in every Sandbox, so they are not listed here. To see yours, open the **Readiness check** (`/demo/preflight`), and set **Detail level** to **Technical**.

| Currency | Payment type | Label | Bank check (3D Secure) |
| --- | --- | --- | --- |
| GBP | One-time and recurring | UK Store – GBP | Optional |
| EUR | One-time and recurring | EU Store – EUR | Required |
| USD | One-time | US Store – One-time | Optional |
| USD | Recurring | US Store – Subscriptions | Optional |

- **The bank check preset uses the euro route in this Sandbox.** EUR is the currency whose route requires a bank check here, so the bank check preset is a euro payment. Say so. **Routing rules** chooses which account takes each route. It does not change the bank check setting, which comes from the routing policy file (EUR defaults to required, other currencies to optional). Change it there before the session, not on stage.
- **Required** means the panel says "Required for this payment" and "The payment only goes ahead if the bank confirms the customer." **Optional** lets you untick **Run the bank check** to pay without it.
- An unsupported currency (the first of JPY, CHF, SEK, NOK, PLN and CZK that your Sandbox does not include) gets a "no merchant account" preset, for example "JPY no merchant account". Its subtitle says "No merchant account takes this currency, so nothing is sent to Braintree." It stops before Braintree is called. In the Sandbox used for the rehearsal, which has GBP, EUR and USD accounts, that is JPY.
- The USD split (one account for one-time payments, another for subscriptions) is the merchant's routing policy, not a Braintree limit.
- PayPal is enabled on all four routes in the routing policy the presenting team uses. That policy is not committed to this repository. The committed example, `routing-demo/config/routing-policies/example.json`, is a shorter two-account illustration and enables PayPal only on the one-time primary account.
- **Check in rehearsal:** the home currency. It is the currency of the gateway's default merchant account, when that account can take one-time payments, and it sets the first preset. The default is set in Braintree, not in this repository. In the setup this guide describes, it is GBP (**UK Store – GBP**).

## Low-value exemption

On an optional bank check route, the **3D Secure 2 bank check** panel offers **Ask the bank to skip the check (low-value exemption)**. For EUR, the option appears only for payments under 30 EUR. For other currencies it is offered at any amount. The limit line under the option shows only in Technical view: "This payment is under the 30 EUR limit for this request." for EUR, and "No limit is listed for GBP in this demo." for other currencies.

Braintree documents a 30 EUR limit for low-value exemptions and no limit for other currencies. The bank decides. Exemptions are granted at the issuer's discretion and are never guaranteed, and the bank may still ask the customer to confirm.

The option is not offered on a required route, because a granted exemption leaves liability with Merchant & Co. and a required route refuses that result. If the bank grants the exemption, fraud chargeback liability stays with Merchant & Co.

## PayPal Sandbox buyer

- Use a PayPal Sandbox buyer account in the PayPal window.
- Each PayPal payment needs a fresh approval. Do not reuse an earlier approval. If you do, the console says "That PayPal approval belongs to an earlier check, so nothing was sent. Check the payment again."
- Closing the PayPal window is safe. The console says "PayPal was closed before approval. No payment was sent."
- 3D Secure does not apply to PayPal.

## PayPal outcomes and Pay Later

### PayPal outcomes

1. Choose the PayPal preset ("<currency> PayPal purchase") on **Run a payment**.
2. Under **Simulate the result** on the payment form, choose **Declined by PayPal** or **Rejected by Braintree**. The PayPal window opens with that outcome's fixed trigger amount.
3. Approve in the PayPal window with a PayPal Sandbox buyer.
4. Read the proof. If Braintree returns the planned result, the proof says so, and no payment was approved. If Braintree approves a payment you planned to decline or reject, the proof reads **Different from the plan** and says not to retry.

| PayPal option | Trigger amount (two-decimal currencies) | What Braintree's testing page lists | Status |
| --- | --- | --- | --- |
| Declined by PayPal | 2001.00 | Processor decline, 2000.00 to 2999.99, with no payment-type qualifier | Check in rehearsal |
| Rejected by Braintree | 5001.00 | Gateway rejection (Application Incomplete), 5001.00, with no payment-type qualifier | Check in rehearsal |

- Braintree's only PayPal-specific decline, 5001.01, is for the mocked PayPal flow. This Sandbox is linked to a real PayPal Sandbox, not the mocked flow, so it does not apply here.
- Whether 2001.00 and 5001.00 give these results for PayPal in this Sandbox is not confirmed. Check both in rehearsal before you present them.
- Zero-decimal currencies use 2001 and 5001, as for cards. Check them in rehearsal too.
- **Technical note (probe, mocked flow).** A probe with a mocked PayPal nonce on the GBP account gave 5001.00 as Braintree documents it. It gave 2001.00 as a processor decline with a duplicate-order response, not a response equal to the amount, so the PayPal decline is not yet proven. A 10.00 decline also returned an unexplained result. This is not the browser flow, and these codes are not for presenter copy.
- Saved PayPal (recurring) is approved only. **Simulate the result** is disabled for it.

### Pay Later

- **Where it shows on the storefront.** The demo places one Pay Later message per page, and PayPal decides whether it shows: a banner under the hero on the home page, one line next to the device count on the devices list (check this one in rehearsal), under the price on the device page, under the Total in the basket, and under the Total in the checkout order summary. None on plans, plan pages, the order confirmation, the 404 page, `/basic` or `/billing`.
- **Where the button shows.** The Pay Later button appears beside PayPal on one-time pages only: the device page, the basket and checkout. Plan pages show PayPal, but no Pay Later button. PayPal says "Reference Transaction and Recurring Payment integrations aren't eligible for Pay Later products." (in each country section of https://developer.paypal.com/docs/checkout/pay-later/us/, checked in December 2026). Check in rehearsal that the message shows on those pages.
- **In the console.** On **Run a payment**, one-time PayPal shows the PayPal and Pay Later buttons, with a Pay Later message under them. No SEPA or card buttons appear.
- **Buyer country.** In a Sandbox configuration, the console and the storefront send `buyer-country=GB` to PayPal's SDK, so the labels read in English. PayPal says not to send this parameter in production. Check the label on the presenting computer in rehearsal.
- **Eligibility.** The Pay Later button appears only when PayPal says it is eligible for the buyer. Saved PayPal (recurring) does not offer Pay Later, because PayPal does not allow Pay Later on reference-transaction and recurring integrations.
- **Copy.** The message and the button come from PayPal. The demo writes no Pay Later copy of its own.

## Dispute outcome

1. On **Run a payment** (`/demo/payments`), run the **chargeback dispute** preset. Braintree settles the sale and opens a Sandbox dispute. Storefront sales are not recorded in the console, so the dispute check does not look at them.
2. Open **Disputes** (`/demo/disputes`). The inbox refreshes every five seconds. If nothing appears, select **Check for disputes now**.
3. Either select **Accept dispute**, or open **Add text evidence**, type `compelling_evidence` or `losing_evidence`, select **Submit evidence**, then select **Finalise evidence**. **Finalise evidence** unlocks once you have added text evidence.

In the Sandbox, `compelling_evidence` wins the dispute and `losing_evidence` loses it. Evidence text is limited to 4,000 characters, and the console does not keep it in the activity history. **Accept dispute** and **Finalise evidence** ask you to confirm first.

## Where things appear

| Item | Location |
| --- | --- |
| Card number, expiry and security code | Run a payment (`/demo/payments`), **Card details** |
| Standard and dispute card hints | Run a payment, above the card fields |
| 3D Secure 2 bank check panel: result choices and card to use | Run a payment, above the card fields |
| Trigger amount note | Run a payment, under the amount (Technical only) |
| PayPal buyer note | Run a payment, **Pay with PayPal Sandbox** |
| PayPal and Pay Later buttons, Pay Later message | Run a payment, **Pay with PayPal Sandbox**; storefront device page, basket and checkout (buttons). Pay Later messages are placed as listed under PayPal outcomes and Pay Later |
| Test cards (summary) | **Presenter notes**, from the Presenter menu on every console page |
| Routes, payment methods and bank check policy | Run a payment, under **Routing and proof**; and the Readiness check |
| Dispute list and actions | Disputes (`/demo/disputes`) |
| How this payment ran (the steps after a run) | Run a payment, below Routing and proof. Hidden until a payment runs |
| What's happening (storefront checkout steps) | Storefront, presenter bar, **What's happening**. Closed by default |
| Redacted route, amount and result evidence | Activity (`/demo/log`), Technical only |
| Pay by bank (iDEAL, Bancontact) | Storefront checkout payment, under **Pay by bank**. Hidden when local payment methods are not available |
| Bank check cards on the storefront | Storefront checkout payment, typed into the card fields. See [Bank check cards on the storefront](#bank-check-cards-on-the-storefront) |
| Customer switcher (the customer menu) | Storefront header. Reads **Guest**, or the signed-in name |
| Merchant console menu (new tab) | Storefront header, on the presenting computer only |
