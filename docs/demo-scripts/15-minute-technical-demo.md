# 15-minute technical demo

For solution engineers, architects and developers. It covers the trust boundary, the proof the console collects, the 3D Secure and recurring paths, and the dispute and webhook boundary.

Before the session, run through the rehearsal checklist in [presenter-guide.md](../presenter-guide.md). Do not run the `demo:verify` commands in the room. They create Sandbox objects.

## Before the audience joins

- Start the app with `npm start`. Open **Readiness check** (`/demo/preflight`) and check the accounts, plans and notification state.
- Open **Run a payment** (`/demo/payments`) on `localhost`.
- If you will edit routes, sign in on **Routing rules** (`/demo/routes`) in a separate tab before the session, so the passcode is not typed on screen.
- Turn on **Technical view** only when you reach the proof section. Turn it back to **Business view** for the business questions.
- Have the Braintree Sandbox Control Panel open in another window, not on the shared screen.

## 0:00 to 1:30: Architecture and trust boundary

Open **Start here** and point to the two doors. Then open **Run a payment**.

Say:

> The browser sends intent only: currency, payment type, payment method, amount and the test scenario. The server resolves the merchant account from the discovered catalog and the routing rules. The browser never sends an account ID. Before any sale, the server checks the account against the catalog, and after the sale it checks the returned account, currency and instrument.

Point to the **Payment** and **Goes to** boxes in **Routing and proof**.

## 1:30 to 3:00: Readiness and honest state

Open **Readiness check**.

Point to **Merchant accounts**, **Routing set-up**, **Payment methods**, **Subscription plans** and **Notifications from Braintree**.

Say:

> Discovery is read-only. Refresh only reads accounts and plans. Notifications are reported as they are: a past notification does not prove that the address works today.

Point to **Review account warnings** if it appears on the Readiness check (the runner's warning box is **Things to check**). Explain any warning rather than hiding it.

## 3:00 to 4:30: Routing rules and rollback (optional)

Only if rehearsed. Open **Routing rules** and sign in with the passcode (it is not shown here).

Say:

> The editor lists only accounts Braintree has already returned, and only lets us assign them within the same currency. It cannot create accounts or change currency, status or the default flag.

Change one assignment, select **Check and save routes**, then return to **Run a payment** and select **Check where it goes** on an affected preset. The route changes on the server.

Then return to **Routing rules**, tick "I understand this replaces the current routing rules.", and select **Restore starting routing**.

If you do not edit routes, show the page and explain the constraint. Keep the timing.

## 4:30 to 6:15: Card one-time route and response proof

On **Run a payment**, select the home currency preset. Select **Check where it goes**, then run it with `4111 1111 1111 1111`.

Switch to **Technical view**. Open:

- **Decision trace**: the checks the server made, in order, and the result of each.
- **Request the browser sent (sensitive data removed)**: the intent, not the account.
- **Braintree's response (sensitive data removed)**: the returned transaction.

Under **Expected vs returned by Braintree**, read the rows. A row reads "Confirmed: Braintree processed this as planned" when Braintree returned what the server expected, and "Mismatch" when it did not.

Say:

> The expected value is what the server chose. The returned value is what Braintree says it did. A mismatch is a failure, not a success.

## 6:15 to 7:30: Same route, different payment method

Select the "PayPal one-time purchase · <currency>" preset. Show that the **Goes to** account is the same as the card route for the same currency and payment type.

Say:

> The payment method does not change the routing. Card and PayPal are routed by currency and payment type alone.

Approve in the PayPal Sandbox window with a Sandbox buyer. Note that each approval is fresh.

## 7:30 to 9:45: Recurring models and vault boundaries

Select "<currency> recurring billing · you run the schedule", then run the first payment. This saves the card (vault) and takes the first charge.

In the saved-payment panel, select **Run next billing cycle**. Point to **Sent to Braintree as** and its **Technical value**. The first recurring charge is sent as customer-initiated first recurring, and later cycles as merchant-initiated recurring.

Then select **Charge a one-time payment with this card** and point out that the one-time charge goes to the one-time account.

If a "Braintree Subscription" preset is listed, show the difference: Braintree runs the schedule. Use **Check subscription status**. Cancel only if rehearsed, and confirm the prompt.

Say:

> A vaulted card can serve several accounts, but the server decides which account each charge goes to. Model A keeps the schedule in our system. Model B hands the schedule to Braintree.

## 9:45 to 12:00: Required bank check and a safe failure

Select "<currency> one-time purchase with a bank check" (the required route, EUR in this build). Select **Check where it goes** and point to **Bank check policy**, **Applies to** and **Bank check result**.

Run with **No challenge**. After success, point to **Fraud chargeback liability moved to the bank** and **Fraud chargeback liability could move to the bank**. The second is what the bank check allows. The first is what Braintree returned.

Say:

> The policy is enforced on the server before any sale. The proof shows the bank check result and the liability fields Braintree returned. We do not infer liability from our own settings.

Then select the failure preset or choose **Fails**. The console stops before any payment request if the card does not match the chosen result.

If the card fields are not set up for the failure path, say so and move on.

## 12:00 to 13:15: Expected failures and the dispute and webhook boundary

Select "<currency> bank decline · test amount" and "<currency> Braintree rejection · test amount". Point to **Expected to be declined by the bank** and **Expected to be rejected by Braintree**. Explain that the amounts are fixed Sandbox triggers (2001.00 and 5001.00 in two-decimal currencies).

Open **Disputes**. Select **Check for disputes now**. Explain the three sources: the Disputes API check, a signed webhook (if a tunnel is configured), and a sample notification.

Say:

> Actions are only offered for a dispute linked to a sale this demo made. Samples are signed locally by the SDK and are read-only.

If a dispute exists from the dispute preset, show **Accept dispute**, **Add text evidence** and **Finalise evidence** (with `compelling_evidence` as the test text). Confirm the prompt for accept and finalise only if rehearsed.

## 13:15 to 14:30: Activity evidence and redaction

Open **Activity** (`/demo/log`). Use **Apply filters** to find the rehearsal payments. Open one.

Point to the redacted persisted event and the operations available for it. Explain that the log keeps route, instrument and result, and not credentials, client tokens, nonces, payment-method tokens or raw webhook payloads.

Say:

> The log is the local record of what this console did. The Braintree Sandbox remains the system of record.

## 14:30 to 15:00: Reset boundary and close

Open **Readiness check**, go to **Reset demo**. Explain that **Clear activity history** clears only the local record, and that it does not change Braintree or undo routing changes. Do not select it in front of the audience unless it is the next step.

Close:

> The server owns routing and the proof. The browser states intent and shows the result. Each boundary is enforced in code and covered by tests.

## Questions you may get

- **Which Braintree calls does the console make?** Discovery of merchant accounts and plans (read-only), client tokens for the resolved account, sales, vault and customer calls for recurring billing, subscription calls, transaction lookup and post-payment actions, the Disputes API search, and reporting searches. The Readiness check says which are read-only.
- **Can the console reach a live merchant account?** No. It is Sandbox-only. If `BRAINTREE_ENVIRONMENT` is set to anything other than `sandbox`, the console shows its gateway-unavailable state and makes no payment calls.
- **Is the console reachable from the internet?** No. It answers only on the presenting computer. It refuses requests that come through a tunnel which sends forwarding headers (ngrok and cloudflared do), so a tunnel to the storefront for Apple Pay keeps the console private. A relay that sends no such headers can still reach it, which is why the console is shown from `localhost` only.
- **What about PCI scope?** Card numbers go into Braintree's Hosted Fields. Ask the team's compliance contact for the formal scope statement. This demo does not make that claim.
- **Is Drop-in used?** No. The demo uses Hosted Fields and the Braintree JavaScript client.
- **Where is the code?** See the root README for the layout, and [routing-demo/README.md](../../routing-demo/README.md) for the console's modules, endpoints and invariants.

## If something goes wrong

Follow the recovery table in [presenter-guide.md](../presenter-guide.md#recovery). For a result you cannot explain, do not retry. Check the transaction in the Sandbox Control Panel first, then run a fresh preview.
