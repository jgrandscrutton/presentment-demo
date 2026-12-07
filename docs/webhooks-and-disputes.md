# Disputes and webhooks

The **Disputes** page (`/demo/disputes`) is the inbox of disputes this demo has recorded. A dispute can reach it in three ways. Only one of them is a live notification from Braintree that needs a public address, and that one is optional for a presentation.

Only disputes on sales made in this demo can be acted on. Everything else is read-only. "Technical only" details show when **Detail level** is set to **Technical**.

## The three ways disputes appear

| Route | Button or source | Where it comes from | How it shows | Can you act on it? |
| --- | --- | --- | --- | --- |
| 1. Disputes check | **Check for disputes now** | The console asks Braintree directly about the most recent sales made from the console (**Run a payment**) | Technical only: Source "Found with the Disputes API" | Yes, if it is linked to a sale made in this demo and is open |
| 2. Signed webhook | Braintree sends a notification to the receiver, through a tunnel | Braintree's signed notification, checked with the Braintree SDK | Technical only: Source "Signed webhook" | Yes, on the same condition |
| 3. Sample | **Send a sample notification** | Signed locally by the Braintree SDK on this computer. Braintree did not send it | A **Sample** tag on the card. Technical only: Source "Sample (signed locally by the Braintree SDK)" | No. Samples are read-only |

### 1. Check for disputes now

- Asks Braintree about up to **ten** of the most recent sales made from the console (**Run a payment**), on the current gateway. Storefront sales are not recorded in the console, so they are not checked.
- Read-only. It changes nothing in Braintree.
- Only one check runs at a time. If one is already running, the page says so.
- The result says what changed, for example "Found 2 disputes: 1 new, 1 with a status update." If there is nothing, it says "No disputes found."
- If there are no recent sales from this demo, the page says: "There are no recent sales from this demo to check yet. Make a payment first."
- It works without a tunnel, so it is the safest way to show a live dispute.

### 2. Signed webhooks (optional, needs a tunnel)

Braintree sends a notification to a public HTTPS address. The console's receiver checks the signature and records the notification. Setup is in the section below.

Notification kinds the console accepts:

- `dispute_opened`, `dispute_won`, `dispute_lost`
- `subscription_charged_successfully`, `subscription_charged_unsuccessfully`, `subscription_went_past_due`

Dispute kinds appear on the Disputes page and in Activity. Subscription kinds appear in Activity only. Other kinds are ignored and logged as unsupported.

### 3. Sample notifications

Use **Send a sample notification** when a tunnel is not available. Open it, choose a type in the **Sample type** list, then select **Send sample**. The list offers three types:

- Dispute opened
- Dispute won
- Dispute lost

The console also accepts subscription sample kinds through its API, but the Disputes page does not offer them.

The sample is signed locally by the Braintree SDK and recorded as if Braintree had sent it. Its card carries a **Sample** tag, and its amount is in the store's home currency, not US dollars. Its ID does not exist in Braintree, so it cannot be checked, accepted, evidenced or finalised. Its status line reads "Sample only. It was made for this demo and does not exist in Braintree, so it cannot be checked or actioned." Say so if asked. A sample proves that the console parses and records notifications. It does not prove that Braintree can reach this computer.

## Reading the inbox

- The page refreshes every five seconds. When Braintree sends an update, it says "Braintree update received. The list refreshes shortly."
- The count line keeps real disputes and samples apart, for example "2 disputes · 1 sample".
- A linked card says it belongs to a sale made in this demo. Where the sale is known, the card also has **Open this payment in Activity**, which opens that sale's row in Activity. A sample says "Sample, not a real sale".
- With no disputes yet, the page offers **Run a chargeback dispute**, which opens the dispute preset in the runner. If the Sandbox has no dispute route, it says "No dispute test route in this Sandbox."

## When a dispute can be acted on

**Accept dispute**, **Finalise evidence** and **Add text evidence** are offered only when all of these are true:

- the dispute is linked to a sale made in this demo,
- it is not a sample, and
- it is open at Braintree. The console checks this live before each action.

If a dispute is not open, its buttons are disabled and the card says "Read-only: this dispute is" followed by its status. For a dispute that is not linked to a sale, the card says "Not linked to a sale made in this demo, so it is read-only." For a sample, it says "Sample only. It was made for this demo and does not exist in Braintree, so it cannot be checked or actioned."

**Accept dispute** and **Finalise evidence** ask you to confirm first. Accepting concedes the disputed amount and cannot be undone. Finalising sends the added evidence to the bank.

To add evidence, open **Add text evidence**, type the text and select **Submit evidence**. The form closes once the text is sent, and **Finalise evidence** unlocks. Evidence text is limited to 4,000 characters, and the console does not keep it in the activity history. In the Sandbox, `compelling_evidence` wins the dispute and `losing_evidence` loses it. See [sandbox-test-data.md](sandbox-test-data.md#dispute-outcome) for the dispute test card.

Dispute actions always run from this computer, through the console's own pages.

## Setting up the webhook receiver and a tunnel

Skip this section if you are using **Check for disputes now** and sample notifications only.

### Ports

- `PORT` (default `3000`) is the storefront and console. Do not point the console's webhook tunnel here. A notification sent to the main app reaches the storefront's own receiver, which handles subscription billing updates at `/api/webhooks/braintree`, not the console.
- `WEBHOOK_PORT` (default `3001`) is the console's receiver. Point the tunnel here.

### Steps

1. In `.env`, set `WEBHOOK_PORT` if you need a different port (1 to 65535). Optionally set `WEBHOOK_PUBLIC_URL` to the address you plan to use. The readiness check shows it, but it does not test it.
2. In a second terminal, start the receiver:
   ```bash
   npm run demo:webhooks
   ```
   It prints `Webhook-only receiver is running on http://127.0.0.1:3001/api/webhooks/braintree`. It always listens on loopback.
3. Start a tunnel from a public HTTPS address to the receiver's port (`WEBHOOK_PORT`). Use a tunnel client that your organisation allows. A temporary tunnel address changes each time you start it, so update step 4 whenever it does.
4. In the Braintree Sandbox Control Panel, open the gear icon, then **API**, then **Webhooks**. Add a destination with the tunnel address followed by `/api/webhooks/braintree`, for example `https://your-tunnel.example/api/webhooks/braintree`. Enable the dispute and subscription kinds listed above. Use the Control Panel's own test option to send a test notification.
5. Open **Readiness check** (`/demo/preflight`), then **Notifications from Braintree**. A notification in the past shows that the receiver worked at that time. It does not show that the address works today. Send a fresh test notification from the Control Panel before you present it as live.

### What the receiver accepts

- Only `POST /api/webhooks/braintree`. Every other path returns 404.
- The request must be form-encoded (`application/x-www-form-urlencoded`) and contain exactly two fields, `bt_signature` and `bt_payload`. Otherwise it returns 400 or 415.
- The signature is checked with the Braintree SDK. An invalid signature returns 400. A notification that cannot be parsed returns 502.
- The receiver does not show a page and does not serve the activity feed. Dispute notifications it accepts appear on the Disputes page and in Activity. Subscription notifications appear in Activity.

## Safety notes

- **The receiver listens on loopback only** (`127.0.0.1`). The tunnel is the only route to it from outside.
- **The console refuses tunnelled requests that send forwarding headers.** Requests that come through a tunnel such as ngrok or cloudflared carry forwarding headers, or a Host name that is not `localhost`, and are refused. A relay that sends neither (for example a proxy that rewrites the Host header to `localhost` and adds no forwarding headers) is not refused, so never point one at the console's port. Keep the console on `localhost`. A tunnel to the storefront for Apple Pay keeps refunds, captures and dispute actions private only when it sends those headers. See [presenting-over-https.md](presenting-over-https.md).
- **Samples are never actionable.** They are labelled, read-only, and cannot be sent to Braintree.
- **Stop the tunnel after the presentation.** Remove the webhook destination from the Control Panel if you no longer need it. Stopping the receiver does not change Braintree.
- **Do not show raw notification payloads or signatures on screen.** The console shows only redacted details. Keep any raw Control Panel webhook logs out of the room.
- **Retries.** Braintree's retry schedule is not documented in the sources used here. Do not promise a redelivery time.

## Disputes outside the demo

Disputes on sales the console did not record, such as storefront sales, still appear in the inbox when Braintree sends them. They show as "Not linked to a sale" and are read-only. This keeps the presenter's actions limited to the sales the console made.
