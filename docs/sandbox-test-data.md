# Sandbox test data: presenter quick reference

Use these values only with the Braintree Sandbox. They are Braintree test data, not real cards or credentials.

Labels below are as shown on screen. "Check in rehearsal" means the value is either not confirmed by Braintree's documentation, or depends on how your Sandbox is set up. Confirm it before you present.

## Test cards

| Use | Card number | Expiry | Security code | Where it appears |
| --- | --- | --- | --- | --- |
| Standard card | 4111 1111 1111 1111 | Any future date | Any 3 digits | Run a payment, under the card fields |
| Dispute | 4023 8984 9398 8028 | Any future date | Any 3 digits | Run a payment, when a dispute preset is selected |
| Fraud screening: review | 4111 1400 0000 0002 | Any future date | Any 3 digits | Run a payment, when a fraud preset is selected. Needs Fraud Protection Advanced enabled |
| Fraud rejection | 4000 1111 1111 1511 | Any future date | Any 3 digits | Run a payment, when a fraud rejection preset is selected. Needs Fraud Protection Advanced enabled |
| Bank check: no challenge | 4000 0000 0000 2701 | 01/29 | Any 3 digits | Bank check panel (default) |
| Bank check: challenge | 4000 0000 0000 2503 | 01/29 | Any 3 digits | Bank check panel |
| Bank check: fails without a challenge | 4000 0000 0000 2925 | 01/29 | Any 3 digits | Bank check panel and presenter notes |
| Bank check: fails after a challenge | 4000 0000 0000 2370 | 01/29 | Any 3 digits | Presenter notes |

Notes:

- The bank check panel shows the card to use for the chosen result. Choosing a different result changes the card; replace the number in the card fields with the one the panel shows.
- The dispute card is submitted without 3D Secure. The dispute preset appears only for a currency whose one-time route has optional bank checks.
- The fraud presets appear only on an optional bank check route, and only work when Fraud Protection Advanced is enabled in the Sandbox Control Panel.
- The bank's challenge window is Sandbox-hosted. The console does not say what to enter there; follow the page as it appears.
- If you choose **Fails** but Braintree authenticates the card in the fields, the console stops and asks for the failure test card. No payment request is sent.
- Any 3-digit security code works with the standard, dispute and bank check cards.
- **Bank check failures:** Braintree lists `4000 0000 0000 2925` as "Failed No-Challenge Authentication" (a frictionless failure, status `authenticate_frictionless_failed`). It lists `4000 0000 0000 2370` as "Failed Challenge Authentication". Use expiry month 01 with the year three years after the current year (01/29 in 2026).

### Other card values

These are not used by a preset, but you can type them into the card fields in the runner.

| Use | Card number | What to expect | Check in rehearsal |
| --- | --- | --- | --- |
| Authentication Insight: Irish-issued card | 4023 4900 0000 0008 | Braintree returns `psd2` (PSD2 strong customer authentication applies) for an EEA acquirer | Yes. The result depends on the route's merchant account, so test on the EUR route |
| Authentication Insight: US-issued card | 4012 0000 3333 0620 | Braintree returns `unregulated` | Yes |
| Basic fraud tools: security code | Enter `200` in the security code field | Security code check shows `N` | Yes. Basic fraud tools only |
| Basic fraud tools: postal code | Enter `20000` as the postcode | Postal code check shows `N` | Yes. Basic fraud tools only |

The Authentication Insight line appears in the bank check panel, above the test result choices. It reads:

- `psd2`: "Braintree expects this payment to fall under PSD2 strong customer authentication, so the bank check is needed."
- `unregulated`: "Braintree does not expect this payment to fall under any strong customer authentication rules."
- `unavailable`: "Braintree could not tell whether strong customer authentication rules apply to this payment."

## Trigger amounts

Sandbox trigger amounts make a payment fail in a fixed, predictable way. They are not converted prices.

| Outcome | Two-decimal currency (for example GBP, EUR) | Zero-decimal currency (for example JPY) | What the console shows |
| --- | --- | --- | --- |
| Declined by the bank | 2001.00 | 2001 | "Declined by the bank (test amount)" |
| Rejected by Braintree | 5001.00 | 5001 | "Rejected by Braintree (test amount)" |

- Each trigger amount has a preset of its own, for the home currency. It is locked to the trigger amount and labelled as a Sandbox test trigger.
- The **Simulate the result** list in **Payment options and test results** sets the outcome. Choosing a trigger outcome requires the trigger amount; the console refuses any other amount.

## Amounts you can type

| Item | Range |
| --- | --- |
| Two-decimal currencies (GBP, EUR, USD) | 0.01 to 1999.99 |
| Zero-decimal currencies (for example JPY) | 1 to 1999, whole numbers only |
| Preset amounts (approved demo payments) | Converted from GBP 10.00 to 17.99 at fixed demo rates. These are illustrative demo rates, not live exchange rates |

## Merchant accounts and routes

The routes come from the connected Sandbox, and the console reads them at start-up. The table below shows the routes this demo is usually set up with. Merchant account IDs differ in every Sandbox, so they are not listed here: check **Readiness check** (`/demo/preflight`) or switch to **Technical view** to see yours.

| Currency | Payment type | Label | Bank check (3D Secure) |
| --- | --- | --- | --- |
| GBP | One-time and recurring | UK Store – GBP | Optional |
| EUR | One-time and recurring | EU Store – EUR | Required |
| USD | One-time | US Store – One-time | Optional |
| USD | Recurring | US Store – Subscriptions | Optional |

- **Required** means the payment must pass the bank check before it is sent. **Optional** lets the presenter run the check or pay without it.
- An unsupported currency (the first of JPY, CHF, SEK, NOK, PLN and CZK that your Sandbox does not include) gets a preset that stops before Braintree is called. In this repository's Sandbox, which has GBP, EUR and USD accounts, that is JPY.
- The USD split (one account for one-time payments, another for subscriptions) is the merchant's routing policy, not a Braintree limit.
- PayPal is enabled on all four routes in this repository's policy.
- **Check in rehearsal:** which currency is the default account. The first preset uses the default account's currency when it has a one-time route. This repository's routing rules make GBP the home currency.

## Low-value exemption (EUR)

On an optional bank check route, the bank check panel offers **Ask the bank to skip the check for this small payment**. For EUR, the request applies to payments under 30 EUR, and the option is hidden above that. Other currencies have no limit listed in this demo, so the bank decides. The option is not offered on a required route, because a granted exemption leaves liability with Merchant & Co. and a required route refuses that result. The bank decides and can still ask the customer to confirm. If the bank grants the exemption, fraud chargeback liability stays with Merchant & Co.

## PayPal Sandbox buyer

- Use a PayPal Sandbox buyer account in the PayPal window.
- Each PayPal payment needs a fresh approval. Do not reuse an earlier approval; the console reports a PayPal approval that belongs to an earlier check and sends nothing.
- Closing the PayPal window is safe. The console reports "PayPal was closed before approval. No payment was sent."
- 3D Secure does not apply to PayPal.

## Dispute outcome

1. Run the dispute preset. Braintree settles the sale and opens a Sandbox dispute.
2. Open **Disputes** (`/demo/disputes`). The inbox refreshes every five seconds. If nothing appears, select **Check for disputes now**.
3. Either select **Accept dispute**, or select **Add text evidence** with `compelling_evidence` or `losing_evidence` as the text, then select **Finalise evidence**.

Evidence text is limited to 4,000 characters. The console does not show or store it. Accept and finalise ask you to confirm first.

## Where things appear

| Item | Location |
| --- | --- |
| Card number, expiry and security code | Run a payment (`/demo/payments`), card fields |
| Standard, dispute and fraud card hints | Run a payment, under the card fields |
| Bank check panel, result choices and card to use | Run a payment, under the card fields |
| Trigger amount note | Run a payment, under the amount |
| PayPal buyer note | Run a payment, PayPal section |
| Test cards (summary) | Run a payment, **Presenter notes** |
| Routes, payment methods and bank check policy | Run a payment (merchant accounts list), and Readiness check |
| Dispute list and actions | Disputes (`/demo/disputes`) |
| Redacted route, amount and result evidence | Activity (`/demo/log`) |
