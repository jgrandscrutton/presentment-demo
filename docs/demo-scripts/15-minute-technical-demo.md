# 15-minute technical demo

For solution engineers, architects and developers. It follows the shopper's path on the storefront (product page, basket, checkout, confirmation), with the **What's happening** drawer open for each step. Then it moves to the merchant console, opened from the header menu, for the proof of a routed payment, the bank check, the back office and reports. It covers the trust boundary, the bank check cards, the customer types, the local payment flow, the vault boundary and the dispute boundary.

**Timings are estimates** until you have timed a full rehearsal. The [10-minute business script](10-minute-business-demo.md) covers the same path for a business audience.

Before the session, run through the rehearsal checklist in [presenter-guide.md](../presenter-guide.md). Do not run the `demo:verify` commands in the room. They create Sandbox objects.

## Before the audience joins

- Start the app yourself, then open the storefront on `localhost`. Open the console from the header's **Merchant console** menu in a second tab on `localhost`.
- Check **Readiness check** (`/demo/preflight`, from the **Merchant console** menu, under **Presenter**): the merchant accounts, plans, notifications, and whether a EUR account exists for pay by bank.
- **Routing rules** (`/demo/routes`) shows its read-only map without signing in, so no passcode is needed to show it. If you will edit routes, sign in on that page in a separate tab before the session, so the passcode is not typed on screen.
- Set the customer switcher to **Guest**. Make sure the first switch to **Returning customer** has already been done in rehearsal.
- Have the Braintree Sandbox Control Panel open in another window, not on the shared screen.
- Use test cards only from the table in [sandbox-test-data.md](../sandbox-test-data.md#test-cards). Type them into the card fields yourself.

## 0:00 to 1:00: Architecture and trust boundary

Open the storefront. Name the path: product, basket, checkout, confirmation, then the console. Point to the customer switcher in the header, and to the **Merchant console** menu.

Say:

> The browser sends intent only: the product, the payment method and the customer. The server does the Braintree calls. The card details never reach our server, because Hosted Fields send them to Braintree directly. In the console, the server resolves the merchant account from the discovered catalogue and the routing rules. The browser never sends an account ID.

## 1:00 to 2:00: Product and basket (express checkout)

Open a phone. Point to the Pay Later message under the price (if PayPal shows it; check in rehearsal), the **Express checkout** label and the wallet buttons. At 1280 x 720, check that **Checkout**, and the PayPal and Pay Later buttons, are in view in the basket.

Say:

> Express checkout is a second route into the same server calls. It skips the checkout steps and goes straight to the sale.

## 2:00 to 4:00: Checkout, Hosted Fields and the 3D Secure step

Go to checkout. Continue as a guest, enter a shipping address and select **Continue to payment**. Open the drawer.

Point to the Hosted Fields steps, **Card fields ready** and **Card details secured**. The second says the card was turned into a one-time token. The drawer shows plain-language steps only, with no request or response bodies: say that deliberately, because the card data never reaches our server.

Type `4000 0000 0000 2701`, expiry `01/29` and any three digits. Select **Place order**. The drawer's 3D Secure step reads **Bank check passed** when Braintree reports that fraud chargeback liability moved to the bank.

Then go back to checkout and type `4000 0000 0000 2370`. The step reads **Bank check did not pass**, the payment is not sent, and nothing is charged. Do not place the order.

Say:

> The store follows what Braintree returns. A failed liability check stops the store before it takes payment.

## 4:00 to 5:00: Customer types and the vault

Select the customer switcher, then **Returning customer**. Say that the switch creates the Sandbox customer the first time, and that later switches reuse it. The customer carries a saved test card.

Open **Checkout**. A returning customer goes straight to payment. Point to **Pay £X with Visa ··2701** in the first payment panel, and to the saved address and account, which are set by the server. Say:

> The saved card belongs to a customer the server owns. The browser does not choose the customer. The saved card still goes through 3D Secure. A first-time customer's card is saved only when the box is ticked, and a guest cannot save a card at all.

Do not place a second live order on a live site.

## 5:00 to 6:00: Pay by bank (if the Sandbox has it)

On checkout, point to **Pay by bank**. If it shows, select iDEAL. Explain the flow: the local payment client starts a payment with the EUR amount from the server's quote, the server stores the payment ID first, then the bank window opens and the store takes the payment once the bank approves. Read the euro line, "Charged in euros: €X at a demo exchange rate of Y. No real money moves."

Say:

> The EUR amount is set by the server at quote time, and the browser cannot change it. Bank payments never vault or bill a card.

If the section is hidden, say that local payment methods are not enabled in this Sandbox. If the bank payment fails to start, the drawer reads **Bank payment did not start** or **Bank payment not completed**. Say the bank payment did not go through, and continue with the card path.

## 6:00 to 7:00: Confirmation and the hand-off

Select **Order confirmed** in the drawer, and read the step.

Say:

> The storefront does not record the sale in the console's activity log, so the back office works from its own payments. The console is the place to act on a payment the console made.

## 7:00 to 9:00: The console: the proof and the back office

Open **Merchant console**, then **Run a payment**. It opens in the console tab. Select the home-currency one-time purchase, and run it with `4111 1111 1111 1111`. Under **Routing and proof**, read **Goes to**, which names the merchant account, and the reason under it. Then read the rows under **What Braintree returned**. The title reads **Confirmed: Braintree processed this as planned** when Braintree returned what the server expected. A row reads **Mismatch** when it did not, and the title reads **Different from the plan**.

Say:

> The expected value is what the server chose. The returned value is what Braintree says it did. A mismatch is a failure, not a success.

Show the **3D Secure 2 bank check** panel above the card fields. Explain that the card you type decides the bank check, and that the result choices set the expectation only.

## 9:00 to 10:00: Vault and recurring boundaries

Open a plan page and save a card for future charges. Then, in the console, open **Run a payment**, select the recurring preset and select **Run next billing cycle**. Point to the recurring proof list under **Routing and proof**, with its **Billing** and **Charge type** rows. The first payment's charge type reads as a first payment of a recurring series, with the customer present, and repeat cycles read as repeat recurring charges, without the customer present.

Say:

> A vaulted card can serve several accounts, but the server decides which account each charge goes to. The store, not the shopper, starts a repeat charge. Local payment methods never vault or recur, so a bank payment never saves a card.

## 10:00 to 11:30: Operations and disputes

Open **Activity** from the **Merchant console** menu. For a payment authorised and not yet captured, show **Capture full amount** or **Partial capture**, and **Void transaction**. On a settled row, show **Refund remaining amount**.

Open **Disputes** and select **Check for disputes now**. Explain the three ways a dispute reaches the inbox: the Disputes API check, a signed webhook (if a tunnel is configured), and a sample notification. A sample carries a **Sample** tag. The check looks only at sales made from the console, so run the chargeback dispute preset first.

Say:

> Accept and evidence actions are only offered for a dispute linked to a sale this demo made. Samples are signed locally by the SDK and cannot be acted on.

## 11:30 to 12:30: Routing and the expected failures

On **Run a payment**, select the bank decline preset (under **More payment types**). Run it. The result is a bank decline, and nothing is approved. Then, under **More payment types**, select the no merchant account preset. Its run button stays disabled, and nothing is sent to Braintree.

Say:

> Each failure ends on a plain reason. Nothing is approved, and an unsupported currency never reaches Braintree.

## 12:30 to 13:30: Reports close

Open **Reports** from the menu (`/demo/reports?window=7d`). Point to **By merchant account**: **Completed value**, **Refunded** and **Net after refunds**. Explain that payments from this console appear after a short search delay, and that the report counts all traffic on the shared merchant accounts.

Open **Presenter**, then **Reset demo** in the console header menu. Explain that **Clear activity history** clears only the local record, and that it does not change Braintree or undo routing changes. Do not select it in front of the audience unless it is the next step.

Close:

> The server owns routing, the expected result and the proof. The browser states intent and shows what came back. Each boundary is enforced in code and covered by tests.

## Questions you may get

- **Which Braintree calls does the storefront make?** A client token for the session, Hosted Fields tokenisation, 3D Secure verification, PayPal and wallet tokenisation, and the server's `transaction.sale`. A saved card adds `paymentMethod.create`, and the returning customer's first switch adds `customer.create`. Bank payments add a local payment start in the browser, then the same sale on the EUR account. The drawer describes each step in plain words and does not name the methods, so give the method names from this answer.
- **Which Braintree calls does the console make?** Discovery of merchant accounts and plans (read-only), client tokens for the resolved account, sales, vault and customer calls for recurring billing, subscription calls, transaction lookup and post-payment actions, the Disputes API search, and reporting searches. The Readiness check says which are read-only.
- **Can the demo reach a live merchant account?** No. It is Sandbox-only. If `BRAINTREE_ENVIRONMENT` is set to anything other than `sandbox`, the console stays in its "gateway unavailable" state and makes no payment calls.
- **Is the console reachable from the internet?** Not by default. It answers on the presenting computer (`localhost`). It refuses requests that come through a tunnel which sends forwarding headers (ngrok and cloudflared do). A relay that sends no such headers can still reach it, so expose only the storefront port through a tunnel, never the console's port. The hosted copy on Render is the exception: there the console is open to anyone with the link, in the Sandbox only, and changing the routing rules still needs the presenter passcode.
- **What about PCI scope?** Card numbers go into Braintree's Hosted Fields. Ask the team's compliance contact for the formal scope statement. This demo does not make that claim.
- **Is Drop-in used?** No. The demo uses Hosted Fields and the Braintree JavaScript client.
- **Where is the code?** See the root README for the layout, and [routing-demo/README.md](../../routing-demo/README.md) for the console's modules, endpoints and invariants.

## If something goes wrong

Follow the recovery table in [presenter-guide.md](../presenter-guide.md#recovery). For a result you cannot explain, do not retry. Check the transaction in the Sandbox Control Panel first, then run a fresh preview.
