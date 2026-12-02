# Sandbox test data: presenter quick reference

Use these values only with the Braintree Sandbox. They are Braintree test data, not real cards or credentials.

Labels below are as shown on screen. "Technical only" means the detail shows only when **Detail level** is set to **Technical**. "Check in rehearsal" means the value is either not confirmed by Braintree's documentation, or depends on how your Sandbox is set up. Confirm it before you present.

## Before a live session

- **Bank check cards.** Check that the 3D Secure settings on the merchant accounts used by the console work. The cards `4000 0000 0000 2701` and `4000 0000 0000 2503` must succeed, and the Sandbox "Purchase Authentication" page must load.
- **Fraud presets are optional.** They need Fraud Protection Advanced enabled in the Sandbox Control Panel. Enable it, or skip the two fraud presets. Without it, the console says that no review decision came back.
- **PayPal.** Have a PayPal Sandbox buyer account ready for the approval window.
- **Disputes.** Run the chargeback dispute preset early, so the dispute is in the inbox before you need it.
- **Reports.** Other people's traffic on the same merchant accounts is included in the numbers. Settled sales appear in the batch for the next settlement date, not straight away.

## Test cards

| Use | Card number | Expiry | Security code | Where it appears |
| --- | --- | --- | --- | --- |
| Standard card | 4111 1111 1111 1111 | Any future date | Any 3 digits | Run a payment, under the card fields. Not for **No challenge** on a bank-check route (see below) |
| Dispute | 4023 8984 9398 8028 | Any future date | Any 3 digits | Run a payment, when the **chargeback dispute** preset is selected |
| Fraud screening: review | 4111 1400 0000 0002 | Any future date | Any 3 digits | Run a payment, when a fraud preset is selected. Optional: needs Fraud Protection Advanced in the Sandbox |
| Fraud rejection | 4000 1111 1111 1511 | Any future date | Any 3 digits | Run a payment, when the fraud rejection preset is selected. Optional: needs Fraud Protection Advanced in the Sandbox |
| Bank check: no challenge | 4000 0000 0000 2701 | 01/29 | Any 3 digits | 3D Secure 2 bank check panel (default) |
| Bank check: challenge | 4000 0000 0000 2503 | 01/29 | Any 3 digits | 3D Secure 2 bank check panel |
| Bank check: fails without a challenge | 4000 0000 0000 2925 | 01/29 | Any 3 digits | 3D Secure 2 bank check panel and presenter notes |
| Bank check: fails after a challenge | 4000 0000 0000 2370 | 01/29 | Any 3 digits | Presenter notes |

Notes:

- **Standard card on a bank-check route.** For **No challenge** on a bank-check route, type `4000 0000 0000 2701`. The standard card `4111 1111 1111 1111` can trigger a bank challenge on that route.
- **The card you type decides the bank check.** The 3D Secure 2 bank check panel shows the card to type for the result you chose. Choosing a different result does not change the card in the fields. Copy the new number (**Copy card number**) and type it in.
- **Bank check challenge.** If a Sandbox page asks for a code, enter `1234`. The console does not say what to enter in the bank's challenge window. Follow the page as it appears.
- The dispute card is submitted without 3D Secure. The chargeback dispute preset appears only for a currency whose one-time route has optional bank checks.
- The fraud presets appear only on an optional bank check route. Without Fraud Protection Advanced in the Sandbox, a fraud preset can still be approved, and the console then says no fraud review decision was returned.
- If you choose **Fails** but Braintree authenticates the card in the fields, the console stops with "The bank check passed, but you selected Fails. Use the failure test card shown above, then try again. No payment was sent."
- Any 3-digit security code works with the standard, dispute and bank check cards.
- **Bank check failures:** **Fails** uses `4000 0000 0000 2925`, a failure with no challenge. `4000 0000 0000 2370` is a failure after a challenge. Braintree's 3D Secure testing page lists both. Use expiry month 01 with the year three years after the current year (01/29 in 2026).

### Other card values

These are not used by a preset, but you can type them into the card fields in the runner.

| Use | Card number | What to expect | Check in rehearsal |
| --- | --- | --- | --- |
| Authentication Insight: Irish-issued card | 4023 4900 0000 0008 | Braintree returns `psd2` (PSD2 strong customer authentication applies) for an EEA acquirer | Yes. The result depends on the route's merchant account, so test on the EUR route |
| Authentication Insight: US-issued card | 4012 0000 3333 0620 | Braintree returns `unregulated` | Yes |
| Basic fraud tools: security code | Enter `200` in the security code field | Security code check shows `N` | Yes. Basic fraud tools only, and a fraud response only when AVS and CVV rules are enabled in the Sandbox |
| Basic fraud tools: postal code | Enter `20000` as the postcode | Postal code check shows `N` | Yes. Basic fraud tools only, and a fraud response only when AVS and CVV rules are enabled in the Sandbox |

The Authentication Insight line appears in the **3D Secure 2 bank check** panel, above the test result choices. It reads:

- `psd2`: "Braintree expects this payment to fall under PSD2 strong customer authentication, so the bank check is needed."
- `unregulated`: "Braintree does not expect this payment to fall under any strong customer authentication rules."
- `unavailable`: "Braintree could not tell whether strong customer authentication rules apply to this payment."

## Trigger amounts

Sandbox trigger amounts make a payment fail in a fixed, predictable way. They are not converted prices.

| Outcome | Two-decimal currency (for example GBP, EUR) | Zero-decimal currency (for example JPY) | Option in **Simulate the result** |
| --- | --- | --- | --- |
| Declined by the bank | 2001.00 | 2001 | Declined by the bank |
| Rejected by Braintree | 5001.00 | 5001 | Rejected by Braintree |

- Each trigger outcome has its own preset, for the home currency: the **bank decline** and **Braintree rejection** presets. Their subtitles say "fixed Sandbox trigger amount".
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

The console reads the routes from the connected Sandbox at start-up, and again when you select **Reload from Braintree**. The table below shows the routes the presenting team's set-up uses. Your labels and policies may differ, and merchant account IDs differ in every Sandbox, so they are not listed here. To see yours, open **Your merchant accounts** on **Run a payment**, or the **Readiness check** (`/demo/preflight`), and set **Detail level** to **Technical**.

| Currency | Payment type | Label | Bank check (3D Secure) |
| --- | --- | --- | --- |
| GBP | One-time and recurring | UK Store – GBP | Optional |
| EUR | One-time and recurring | EU Store – EUR | Required |
| USD | One-time | US Store – One-time | Optional |
| USD | Recurring | US Store – Subscriptions | Optional |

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
- The PayPal window can show extra buttons (for example SEPA or card) and Pay Later labels in the buyer's language. These come from the PayPal Sandbox settings, not from this demo. If a presenter is asked, say so.
- Each PayPal payment needs a fresh approval. Do not reuse an earlier approval. If you do, the console says "That PayPal approval belongs to an earlier check, so nothing was sent. Check the payment again."
- Closing the PayPal window is safe. The console says "PayPal was closed before approval. No payment was sent."
- 3D Secure does not apply to PayPal.

## Dispute outcome

1. Run the **chargeback dispute** preset. Braintree settles the sale and opens a Sandbox dispute.
2. Open **Disputes** (`/demo/disputes`). The inbox refreshes every five seconds. If nothing appears, select **Check for disputes now**.
3. Either select **Accept dispute**, or open **Add text evidence**, type `compelling_evidence` or `losing_evidence`, select **Submit evidence**, then select **Finalise evidence**. **Finalise evidence** unlocks once you have added text evidence.

In the Sandbox, `compelling_evidence` wins the dispute and `losing_evidence` loses it. Evidence text is limited to 4,000 characters, and the console does not keep it in the activity history. **Accept dispute** and **Finalise evidence** ask you to confirm first.

## Where things appear

| Item | Location |
| --- | --- |
| Card number, expiry and security code | Run a payment (`/demo/payments`), **Card details** |
| Standard, dispute and fraud card hints | Run a payment, under the card fields |
| 3D Secure 2 bank check panel: result choices and card to use | Run a payment, under the card fields |
| Trigger amount note | Run a payment, under the amount (Technical only) |
| PayPal buyer note | Run a payment, **Pay with PayPal Sandbox** |
| Test cards (summary) | Run a payment, **Presenter notes** (also in the Presenter menu) |
| Routes, payment methods and bank check policy | Run a payment, **Your merchant accounts**; and the Readiness check |
| Dispute list and actions | Disputes (`/demo/disputes`) |
| Redacted route, amount and result evidence | Activity (`/demo/log`), Technical only |
