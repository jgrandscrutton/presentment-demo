# 15-minute technical demo

For solution engineers, architects and developers. It follows the shopper's path on the storefront (product page, basket, checkout, confirmation), with the developer panel open for the requests and responses. Then it moves to the merchant console, the back office, for capture, refund, routing and reports. It covers the trust boundary, the 3D Secure scenarios, the local payment flow, the vault and recurring boundaries, and the dispute boundary.

**Timings are estimates** until you have timed a full rehearsal. The [10-minute business script](10-minute-business-demo.md) covers the same path for a business audience.

Before the session, run through the rehearsal checklist in [presenter-guide.md](../presenter-guide.md). Do not run the `demo:verify` commands in the room. They create Sandbox objects.

## Before the audience joins

- Start the app yourself, then open the storefront on `localhost`. Open the console (`/demo/log`) in a second tab on `localhost`.
- Check **Readiness check** (`/demo/preflight`, from the **Presenter** menu): the merchant accounts, plans, notifications, and whether a EUR account exists for pay by bank.
- If you will edit routes, sign in on **Routing rules** (`/demo/routes`) in a separate tab before the session, so the passcode is not typed on screen.
- Turn on **Technical** in the panel only when you reach the requests and responses. Turn it back to **Business** for the business questions. The console header has the same switch.
- Have the Braintree Sandbox Control Panel open in another window, not on the shared screen.
- Use test cards only from the scenario picker or the table in [sandbox-test-data.md](../sandbox-test-data.md#test-cards).

## 0:00 to 1:00: Architecture and trust boundary

Open the storefront. Name the path: product, basket, checkout, confirmation, then the console. Point to the **What's happening** button in the presenter bar.

Say:

> The browser sends intent only: the product, the payment method and, in this demo, the test scenario. The server does the Braintree calls. The card details never reach our server, because Hosted Fields send them to Braintree directly. In the console, the server resolves the merchant account from the discovered catalogue and the routing rules. The browser never sends an account ID.

## 1:00 to 2:00: Product and basket (express checkout)

Open a phone. Point to the **Express checkout** label and the wallet buttons. At 1280 x 720, check that PayPal and Pay Later are above the fold in the basket.

Say:

> Express checkout is a second route into the same server calls. The panel shows the stage tracker jump from Product or Basket to Payment details, with Basket and Checkout marked as skipped.

## 2:00 to 4:00: Checkout, Hosted Fields and the 3D Secure step

Go to checkout. Continue as a guest, enter a shipping address and select **Continue to payment**. Open the panel and set **Technical** view.

Point to the Hosted Fields steps, **Card fields ready** and **Card details secured**. Open the **Request** and **Response** blocks for the tokenisation step. The response carries the card's type, BIN, last four and expiry, and a masked nonce. Point out that the card number is not shown, and no CVV is logged.

Select **Frictionless pass**. The card number, expiry `01/29` and CVV `123` fill in. Select **Place order**. Open the **3D Secure** step: the `threeDSecure.verifyCard()` request carries the amount, BIN and a masked email, and the response carries `liabilityShifted`, `liabilityShiftPossible` and the 3D Secure status. The step reads **Expected**, then **Braintree returned**.

Then go back to checkout and select **Challenge fail**. The outcome line reads "Bank check fails, so the store stops before taking payment. Nothing is charged." Do not place the order. Point to the stage tracker: the 3D Secure stage is marked, and no authorisation call is made.

Say:

> The scenario sets the expectation, not the outcome. The store follows what Braintree returns. A mismatch is shown as a mismatch, and the store does not take payment on a failed liability check.

## 4:00 to 5:00: Pay by bank (if the Sandbox has it)

On checkout, point to **Pay by bank**. If it shows, select iDEAL. Explain the flow: the local payment client starts a payment with the EUR amount from the server's quote, the server stores the payment ID first, then the bank window opens and the store takes the payment with the approval. Read the euro line, "Charged in euros: €X at a demo exchange rate of Y. No real money moves."

Say:

> The EUR amount is set by the server at quote time, and the browser cannot change it. The server rejects a client-sent amount for bank payments, and it never vaults or bills a bank payment.

If the section is hidden, say that local payment methods are not enabled in this Sandbox, and show the Technical note in the panel.

## 5:00 to 6:00: Confirmation and the hand-off

Select **Order confirmed** in the panel, and read the server's trace in the step. It lists the Braintree calls in order, with the redacted request and response for each: `transaction.sale`, and `paymentMethod.create` when a card was saved.

Select **View in the merchant console**.

Say:

> The server records the sale in the console's event log, and the confirmation links to it by event ID. The recording never fails the checkout. If it fails, the server logs it and the order still completes.

## 6:00 to 8:00: The console: the proof and the back office

In **Activity**, the sale reads **Storefront purchase**, with a **Storefront** tag. Open the row. Show the redacted record, and the actions Braintree allows for its current status: **Capture full amount**, **Partial capture**, **Void transaction**, **Refund remaining amount** or **Partial refund**. **Settle now · Sandbox only** is a Sandbox shortcut.

Explain that the actions depend on Braintree's current status, and that each action is its own row in the log.

Then open **Run a payment** (the extra), select the home-currency one-time purchase, select **Check where it goes**, and run it with `4111 1111 1111 1111`. Switch to **Technical** view and open:

- **Decision trace**: the checks the server made, in order.
- **Request the browser sent (sensitive data removed)**: the intent, not the account.
- **Braintree's response (sensitive data removed)**: the returned transaction.

Under **What Braintree returned**, read the rows. The title reads **Confirmed: Braintree processed this as planned** when Braintree returned what the server expected. A row reads **Mismatch** when it did not, and the title reads **Different from the plan**.

Say:

> The expected value is what the server chose. The returned value is what Braintree says it did. A mismatch is a failure, not a success.

## 8:00 to 9:30: Vault and recurring boundaries (plan pages)

Open a plan page and save a card for future charges. Then, in the console, open the saved payment panel and select **Run next billing cycle**. Point to **Sent to Braintree as** and its technical value. The first payment shows as a customer-present recurring payment, and repeat cycles as merchant-initiated. The technical values are `recurring_first` and `recurring`.

Say:

> A vaulted card can serve several accounts, but the server decides which account each charge goes to. The store, not the shopper, starts a repeat charge. Local payment methods never vault or recur, so a bank payment never saves a card.

## 9:30 to 11:00: Operations and disputes

Return to Activity. For a payment authorised and not yet captured, show **Capture full amount** or **Partial capture**, and **Void transaction**. On a settled row, show **Refund remaining amount**.

Open **Disputes** and select **Check for disputes now**. Explain the three sources: the Disputes API check, a signed webhook (if a tunnel is configured), and a sample notification.

Say:

> Accept and evidence actions are only offered for a dispute linked to a sale this demo made. Samples are signed locally by the SDK and cannot be acted on.

## 11:00 to 12:30: Routing and the expected failures (Run a payment)

On **Run a payment**, select the bank decline preset (a lead preset). Run it. The result is a bank decline, and nothing is approved. Then, under **More payment types**, select the no merchant account preset. Its run button is disabled, and nothing is sent to Braintree.

Say:

> Each failure ends on a plain reason. Nothing is approved, and an unsupported currency never reaches Braintree.

## 12:30 to 13:30: Reports close

Open **Reports** (`/demo/reports?window=7d`). Point to **By merchant account**: **Completed value**, **Refunded** and **Net after refunds**. Explain that payments from this console appear after a short search delay, and that the report counts all traffic on the shared merchant accounts.

Open **Presenter**, then **Reset demo**. Explain that **Clear activity history** clears only the local record, and that it does not change Braintree or undo routing changes. Do not select it in front of the audience unless it is the next step.

Close:

> The server owns routing, the expected result and the proof. The browser states intent and shows what came back. Each boundary is enforced in code and covered by tests.

## Questions you may get

- **Which Braintree calls does the storefront make?** A client token for the session, Hosted Fields tokenisation, 3D Secure verification, PayPal and wallet tokenisation, and the server's `transaction.sale`. A saved card adds `paymentMethod.create`. Bank payments add a local payment start in the browser, then the same sale on the EUR account. The panel's request and response blocks show each call.
- **Which Braintree calls does the console make?** Discovery of merchant accounts and plans (read-only), client tokens for the resolved account, sales, vault and customer calls for recurring billing, subscription calls, transaction lookup and post-payment actions, the Disputes API search, and reporting searches. The Readiness check says which are read-only.
- **Can the demo reach a live merchant account?** No. It is Sandbox-only. If `BRAINTREE_ENVIRONMENT` is set to anything other than `sandbox`, the console refuses to run against it.
- **Is the console reachable from the internet?** Not by default. It answers on the presenting computer (`localhost`). It refuses requests that come through a tunnel which sends forwarding headers (ngrok and cloudflared do). A relay that sends no such headers can still reach it, so expose only the storefront port through a tunnel, never the console's port.
- **What about PCI scope?** Card numbers go into Braintree's Hosted Fields. Ask the team's compliance contact for the formal scope statement. This demo does not make that claim.
- **Is Drop-in used?** No. The demo uses Hosted Fields and the Braintree JavaScript client.
- **Where is the code?** See the root README for the layout, and [routing-demo/README.md](../../routing-demo/README.md) for the console's modules, endpoints and invariants.

## If something goes wrong

Follow the recovery table in [presenter-guide.md](../presenter-guide.md#recovery). For a result you cannot explain, do not retry. Check the transaction in the Sandbox Control Panel first, then run a fresh preview.
