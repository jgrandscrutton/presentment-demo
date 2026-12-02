# 15-minute technical demo

For solution engineers, architects and developers. It follows the five stops on **Start here**, with the eight-step walkthrough (**Full walkthrough (eight steps)**) for the extra depth on recurring billing and failures. It covers the trust boundary, the proof the console collects, the narration panels, the bank check and recurring paths, and the dispute and webhook boundary.

**Timings are estimates** until you have timed a full rehearsal. The [10-minute business script](10-minute-business-demo.md) covers the same five stops for a business audience.

Before the session, run through the rehearsal checklist in [presenter-guide.md](../presenter-guide.md). Do not run the `demo:verify` commands in the room. They create Sandbox objects.

## Before the audience joins

- Start the app with `npm start`. Open **Readiness check** (`/demo/preflight`, from the **Presenter** menu) and check the accounts, plans and notification state.
- Open **Run a payment** (`/demo/payments`) on `localhost`.
- If you will edit routes, sign in on **Routing rules** (`/demo/routes`, from the **Presenter** menu) in a separate tab before the session, so the passcode is not typed on screen.
- Turn on **Technical** (in the header, under **Detail level**) only when you reach the proof section. Turn it back to **Business** for the business questions.
- Have the Braintree Sandbox Control Panel open in another window, not on the shared screen.
- Use test cards only from the table in the presenter notes.

## 0:00 to 1:00: Architecture and trust boundary

Open **Start here**. Name the five stops. Point to stop 1's button, **Open a phone in the storefront**, and stop 3's, **Run a payment**.

Say:

> The browser sends intent only: currency, payment type, payment method, amount and the test scenario. The server resolves the merchant account from the discovered catalogue and the routing rules. The browser never sends an account ID. Before any sale, the server checks the account against the catalogue, and after the sale it checks the returned account, currency and instrument.

## 1:00 to 2:00: Storefront checkout (stops 1 and 2, stop at payment)

Select **Open a phone in the storefront**. Add a device to the basket, select **Checkout**, continue as a guest, enter a shipping address and select **Continue to payment**. Stop before **Place order**.

Select **What's happening** in the presenter bar. It is a closed-by-default panel that lists the checkout steps as they happen: the connection to Braintree, the card fields, the one-time token, and PayPal's steps if you use them. Its Technical setting shows the API names. It does not push the page. Escape closes it. On the way, point to the Pay Later message under the menu bar, and to the Pay Later button beside PayPal on the device and checkout pages, when PayPal offers it. At 1280 x 720 the PayPal buttons sit below the fold, so scroll to them.

Say:

> The store's own checkout runs on its own Sandbox account. It is not routed by the console's rules, and it does not appear in Activity or Disputes.

Then return to **Run a payment** using the presenter bar's **Merchant console** link.

## 2:00 to 4:00: Routing and the response proof (stop 3)

On **Run a payment**, select the home currency preset ("<currency> one-time purchase"). Select **Check where it goes**, then run it with `4111 1111 1111 1111`.

Switch to **Technical view**. Open:

- **Decision trace**: the checks the server made, in order, and the result of each.
- **Request the browser sent (sensitive data removed)**: the intent, not the account.
- **Braintree's response (sensitive data removed)**: the returned transaction.

Under **What Braintree returned**, read the rows. The title reads **Confirmed: Braintree processed this as planned** when Braintree returned what the server expected. A row reads **Mismatch** when it did not, and the title reads **Different from the plan**.

Read **How this payment ran** below the proof. Each step comes from Braintree's answer and the route the payment took, and a status the screen does not describe reads as such.

Select **Open this payment in Activity**.

Say:

> The expected value is what the server chose. The returned value is what Braintree says it did. A mismatch is a failure, not a success.

## 4:00 to 5:00: Second currency (optional)

Select the second currency's one-time preset ("<alt currency> one-time purchase"), if your Sandbox has one. Show **Goes to**: the route differs by currency.

Say:

> The currency decides the account. The payment type and the rule decide the rest.

## 5:00 to 7:00: Bank check, liability and a failure (walkthrough step 3)

Select the preset named "<currency> purchase with a bank check" (the currency with a required route; in this Sandbox that is EUR, so say the payment is in euros). Select **Check where it goes**. Point to **Bank check policy**, **Applies to** (Technical view) and **Bank check result**.

Under **Bank check result to test**, leave **No challenge** selected. Type `4000 0000 0000 2701`, not the standard card, because a standard card can trigger a challenge on this route. Run it with **Check card and pay**. If a Sandbox page asks for a code, enter `1234`.

After success, point to **Fraud chargeback liability moved to the bank** and **Fraud chargeback liability could move to the bank** (Technical view). The second is what the bank check allows. The first is what Braintree returned.

Say:

> The policy is enforced on the server before any sale. The proof shows the bank check result and the liability fields Braintree returned. We do not infer liability from our own settings.

Then choose **Fails** and type `4000 0000 0000 2925`, or `4000 0000 0000 2370` for a failure after a challenge. Choosing **Fails** always stops in the console before any payment is sent. Typing `2925` with **No challenge** on the GBP one-time preset does reach Braintree, which rejected it in the Sandbox run, and the console shows **Different from the plan**. Mark that result check in rehearsal. Retry on the page.

If the card fields are not set up for the failure path, say so and move on.

## 7:00 to 8:00: PayPal and Pay Later (walkthrough step 4)

Select the "<currency> PayPal purchase" preset. Show that the **Goes to** account is the same as the card route for the same currency and payment type. The panel shows the PayPal button and, on a one-time payment, the Pay Later button beside it when PayPal says it is eligible, with a Pay Later message. Only these two buttons appear.

Say:

> The payment method does not change the routing. Card and PayPal are routed by currency and payment type alone.

Approve in the PayPal Sandbox window with a Sandbox buyer. Each approval is fresh.

Optional, check in rehearsal first: **Simulate the result** offers **Declined by PayPal** (2001.00) and **Rejected by Braintree** (5001.00). Braintree's documentation does not confirm the PayPal decline for this Sandbox, and a mocked-flow probe matched only the rejection. If Braintree approves a planned decline, the proof reads **Different from the plan**.

## 8:00 to 10:00: Recurring billing and vault boundaries (walkthrough step 5)

Select "<currency> recurring billing", then run the first payment. The button saves the card (vault) and takes the first charge.

In the saved-payment panel, select **Run next billing cycle**. Point to **Sent to Braintree as** and its **Technical value**. The first payment shows as "First payment of a recurring series (customer present)", and repeat cycles as "Repeat recurring charge (merchant-initiated)". The technical values are `recurring_first` and `recurring`.

Then select **Charge a one-time payment with this card** and point out that the one-off charge is routed by its own rule, using the same saved card.

If a "<currency> Braintree Subscription" preset is listed, show the difference: Braintree runs the schedule. Use **Check subscription status**. Cancel only if rehearsed, and confirm the prompt. The subscription controls stay on this page only.

Say:

> A vaulted card can serve several accounts, but the server decides which account each charge goes to. "You run the billing schedule" keeps the schedule in our system. "Braintree runs the billing schedule" hands it to Braintree.

## 10:00 to 12:00: Operations (stop 4, walkthrough step 6)

Select "<currency> authorise now, capture later", and run it. When it is authorised, open its row in **Activity**. Show **Capture full amount** or **Partial capture**, and **Void transaction**. On a settled row, show **Refund remaining amount** or **Partial refund**, and **Settle now · Sandbox only**, which is a Sandbox-only shortcut.

Explain that the actions depend on Braintree's current status. Each action is its own row in the log.

## 12:00 to 13:00: Disputes (walkthrough step 7, only if time)

Select "<currency> chargeback dispute", then open **Disputes** and select **Check for disputes now**. Explain the three sources: the Disputes API check, a signed webhook (if a tunnel is configured), and a sample notification.

Say:

> Accept and evidence actions are only offered for a dispute linked to a sale this demo made. Samples are signed locally by the SDK and cannot be acted on.

If an open dispute exists, show **Accept dispute**, **Add text evidence** and **Finalise evidence** (with `compelling_evidence` as the test text). Confirm the prompt for accept and finalise only if rehearsed.

## 13:00 to 14:00: Expected failures (walkthrough step 8)

Select "<currency> bank decline" and run it. The result is a bank decline, and nothing is approved. Then select "<currency> Braintree rejection" and run it. In **More options**, **Simulate the result** shows **Declined by the bank** or **Rejected by Braintree**. Explain that the amounts are fixed Sandbox triggers (2001.00 and 5001.00 in two-decimal currencies).

Then select the "<currency> no merchant account" preset. Its run button is disabled, and nothing is sent. Point to **Run the approved purchase** and **Readiness check**.

Say:

> Each failure ends on a plain reason. Nothing is approved, and an unsupported currency never reaches Braintree.

## 14:00 to 15:00: Reports close and reset boundary

Select **Open reports** (`/demo/reports?window=7d`). Point to **By merchant account**: **Completed value**, **Refunded** and **Net after refunds**. Explain that payments from this console appear after a short search delay, and that the report counts all traffic on the shared merchant accounts.

Open **Presenter**, then **Reset demo**. Explain that **Clear activity history** clears only the local record, and that it does not change Braintree or undo routing changes. Do not select it in front of the audience unless it is the next step. The **Readiness check** is read-only and optional.

Close:

> The server owns routing and the proof. The browser states intent and shows the result. Each boundary is enforced in code and covered by tests.

## Questions you may get

- **Which Braintree calls does the console make?** Discovery of merchant accounts and plans (read-only), client tokens for the resolved account, sales, vault and customer calls for recurring billing, subscription calls, transaction lookup and post-payment actions, the Disputes API search, and reporting searches. The Readiness check says which are read-only.
- **Can the console reach a live merchant account?** No. It is Sandbox-only. If `BRAINTREE_ENVIRONMENT` is set to anything other than `sandbox`, the console refuses to run against it.
- **Is the console reachable from the internet?** Not by default. It answers on the presenting computer (`localhost`). It refuses requests that come through a tunnel which sends forwarding headers (ngrok and cloudflared do). A relay that sends no such headers can still reach it, so expose only the storefront port through a tunnel, never the console's port.
- **What about PCI scope?** Card numbers go into Braintree's Hosted Fields. Ask the team's compliance contact for the formal scope statement. This demo does not make that claim.
- **Is Drop-in used?** No. The demo uses Hosted Fields and the Braintree JavaScript client.
- **Where is the code?** See the root README for the layout, and [routing-demo/README.md](../../routing-demo/README.md) for the console's modules, endpoints and invariants.

## If something goes wrong

Follow the recovery table in [presenter-guide.md](../presenter-guide.md#recovery). For a result you cannot explain, do not retry. Check the transaction in the Sandbox Control Panel first, then run a fresh preview.
