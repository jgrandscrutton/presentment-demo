# Disputes and webhooks

The **Disputes** page (`/demo/disputes`) shows disputes for sales made in this demo. A dispute can reach the page in three ways. Only one of them is a live notification from Braintree that needs a public address, and that one is optional for a presentation.

## The three ways disputes appear

| Route | Button or source | Where it comes from | Label on the page | Can you act on it? |
| --- | --- | --- | --- | --- |
| 1. Disputes API check | **Check for disputes now** | The console asks Braintree directly about the most recent sales in this demo | "Found with the Disputes API" | Yes, if it is linked to a sale made in this demo and is open |
| 2. Signed webhook | Braintree sends a notification to the receiver, through a tunnel | Braintree's signed notification, checked with the Braintree SDK | "Signed webhook" | Yes, on the same condition |
| 3. Sample notification | **Send a sample notification** | Signed locally by the Braintree SDK on this computer. Braintree did not send it | "Sample (signed locally by the Braintree SDK)" | No. Samples are read-only |

### 1. Check for disputes now

- Asks Braintree about up to **ten** of the most recent sales in this demo, on the current gateway.
- Read-only. It changes nothing in Braintree.
- Only one check runs at a time. If one is already running, the page says so.
- If there are no recent sales from this demo, the page says: "There are no recent sales from this demo to check yet. Make a payment first."
- It works without a tunnel, so it is the safest way to show a live dispute.

### 2. Signed webhooks (optional, needs a tunnel)

Braintree sends a notification to a public HTTPS address. The console's receiver checks the signature and records the notification. Setup is in the section below.

Notification kinds the console accepts:

- `dispute_opened`, `dispute_won`, `dispute_lost`
- `subscription_charged_successfully`, `subscription_charged_unsuccessfully`, `subscription_went_past_due`

Other kinds are ignored and logged as unsupported.

### 3. Sample notifications

Use **Send a sample notification** when a tunnel is not available. Choose one of these in the **Notification** list:

- Dispute opened
- Dispute won
- Dispute lost
- Subscription payment taken
- Subscription payment failed
- Subscription past due

The sample is signed locally by the Braintree SDK and recorded as if Braintree had sent it. It is labelled as a sample. Its ID does not exist in Braintree, so it cannot be checked, accepted, evidenced or finalised. Say so if asked. A sample proves that the console parses and records notifications. It does not prove that Braintree can reach this computer.

## When a dispute can be acted on

The console offers **Accept dispute**, **Add text evidence** and **Finalise evidence** only when all of these are true:

- the dispute is linked to a sale made in this demo, and
- it is not a sample, and
- it is open.

For any other dispute, the page shows "This dispute is not linked to a verified sale made in this demo, so it is read-only."

Accept and finalise ask you to confirm first. Accept concedes the disputed amount and cannot be undone. Finalise submits the evidence to the bank. Text evidence is limited to 4,000 characters, and the console does not show or store it. Braintree's Sandbox accepts `compelling_evidence` or `losing_evidence` as test text. See [sandbox-test-data.md](sandbox-test-data.md#dispute-outcome) for the dispute test card.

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
4. In the Braintree Sandbox Control Panel, open the gear icon, then **API**, then **Webhooks**. Add a destination with the tunnel address followed by `/api/webhooks/braintree`, for example `https://your-tunnel.example/api/webhooks/braintree`. Enable the dispute and subscription kinds listed above. Use **Check URL** to send a test notification.
5. Open **Readiness check** (`/demo/preflight`), then **Notifications from Braintree**. A notification in the past shows that the receiver worked at that time. It does not show that the address works today. Send a fresh **Check URL** notification before you present it as live.

### What the receiver accepts

- Only `POST /api/webhooks/braintree`. Every other path returns 404.
- The request must be form-encoded (`application/x-www-form-urlencoded`) and contain exactly two fields, `bt_signature` and `bt_payload`. Otherwise it returns 400 or 415.
- The signature is checked with the Braintree SDK. An invalid signature returns 400. A notification that cannot be parsed returns 502.
- The receiver does not show a page and does not serve the activity feed. Notifications it accepts appear in the console's Disputes page and Activity.

## Safety notes

- **The receiver listens on loopback only** (`127.0.0.1`). The tunnel is the only route to it from outside.
- **The console refuses tunnelled requests that send forwarding headers.** Requests that come through a tunnel such as ngrok or cloudflared carry forwarding headers, or a Host name that is not `localhost`, and are refused. A relay that sends neither (raw `ssh -R` port forwarding, or a misconfigured proxy) is not refused, so never point one at the console's port. Keep the console on `localhost`. A tunnel to the storefront for Apple Pay keeps refunds, captures and dispute actions private only when it sends those headers. See [presenting-over-https.md](presenting-over-https.md).
- **Samples are never actionable.** They are labelled, read-only, and cannot be sent to Braintree.
- **Stop the tunnel after the presentation.** Remove the webhook destination from the Control Panel if you no longer need it. Stopping the receiver does not change Braintree.
- **Do not show raw notification payloads or signatures on screen.** The console does not display them. Keep any raw Control Panel webhook logs out of the room.
- **Retries.** Braintree's retry schedule is not documented in the sources used here. Do not promise a redelivery time.

## Disputes outside the demo

Disputes on sales not made in this demo still appear in the inbox when Braintree sends them, but they are read-only. This keeps the presenter's actions limited to the sales the demo made.
