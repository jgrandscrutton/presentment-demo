# Presenting Apple Pay over HTTPS

Apple Pay only runs on a secure page. This guide covers why, how to show it from a stable HTTPS address, and what to set up in the Sandbox. Read it before you plan to show Apple Pay.

## What needs HTTPS

| Wallet | Where it shows | Requirement |
| --- | --- | --- |
| Apple Pay | Storefront checkout, payment step (express wallets) | The page must be HTTPS. The button appears only on an Apple device that can pay, when the page is HTTPS. The storefront checks `location.protocol` before it creates the button |
| Google Pay | Storefront checkout | A secure context. `http://localhost` counts as secure, so the local demo works without HTTPS. A public address needs HTTPS |
| PayPal | Storefront and console | Works on `localhost` |

Apple Pay does not show in the console's **Run a payment** runner. The runner offers Card and PayPal only. Show Apple Pay in the storefront.

## Option A: present the storefront over a tunnel

Use this when you need Apple Pay on a device. The tunnel gives the storefront a public HTTPS address.

1. Start the app as usual (`npm start`).
2. Start a tunnel from a stable HTTPS domain to the **main app port** (`PORT`, default `3000`). Use a tunnel client your organisation allows. Reserved or fixed domains stay the same between sessions; temporary ones do not, and each new address must be registered again.
3. Register the exact domain in the Sandbox Control Panel (see below).
4. Open the storefront at the tunnel address on the Apple device, in Safari or Chrome.
5. Keep the console on the presenting computer:
   - Open a second browser tab on `http://localhost:3000/demo` (or `http://localhost:3000/demo/payments`) **on the presenting computer**.
   - Do not open the console through the tunnel address. A tunnel that sends forwarding headers (ngrok and cloudflared do) is refused with a 403 and the page "The merchant console runs on the presenting computer."
   - On the tunnel address the storefront's presenter bar has no console links. It shows **Storefront** and the note "The merchant console runs on the presenting computer." Use the `localhost` tab instead.

The console's refusal is deliberate. Tunnelled requests that carry forwarding headers, or a Host name that is not `localhost`, are refused, so refunds, captures and dispute actions stay on the presenting computer. The check is not a guarantee against every relay: a relay that adds no forwarding headers and keeps a loopback Host (for example a proxy that rewrites the Host header to `localhost` and adds no forwarding headers, such as nginx with default settings) looks like this computer. Use a tunnel that sends those headers for the storefront, and never tunnel the console's port.

## Option B: show Apple Pay without a device

You cannot demonstrate a real Apple Pay sheet without a device. Describe the flow, and show the storefront's wallet area on `localhost` (where Apple Pay is not offered), with the card and PayPal options. Say that Apple Pay appears on a supported device over HTTPS, and do not show a payment you have not run.

## Sandbox setup for Apple Pay

These steps come from the Braintree documentation summarised for this build. Check them against the live Braintree documentation before a customer-facing session.

1. **Register the web domain.** In the Sandbox Control Panel: open the gear icon, then **Account Settings**, then **Payment Methods**, then **Apple Pay Options**, then **Web Domains (Safari)**. Select **+ Add** and enter the exact, fully qualified domain of the tunnel, with no path. A different subdomain counts as a different domain.
2. **Use an Apple Pay-capable device.** An iPhone, iPad or Mac that supports Apple Pay in Safari or Chrome.
3. **Sign the device into an Apple sandbox tester account** (an iCloud or iTunes Connect sandbox tester), not a personal Apple ID.
4. **Use Apple sandbox test cards** on that device.
5. **Fraud tools.** Basic fraud tools are not compatible with Apple Pay. Premium fraud tools are. If you show fraud screening in the same session, check that Apple Pay still works with the tools you have enabled.
6. **The association file** (the domain-verification file) is described for production only. Do not promise that the Sandbox needs it.

## Google Pay

- Enable Google Pay in the Sandbox Control Panel: gear icon, then **Account Settings**, then **Payment Methods**, and turn on Google Pay.
- Local demo: works on `http://localhost`, which the browser treats as secure.
- Over a tunnel: the page must be HTTPS.
- The storefront's Google Pay flow uses GBP. Google Pay in production also needs a Google merchant ID (`GOOGLE_PAY_MERCHANT_ID`). It is not needed for the Sandbox.

## Checklist before a session that shows Apple Pay

- [ ] Tunnel address is the main app port (`PORT`), not the webhook port.
- [ ] The exact domain is listed under Apple Pay Options, Web Domains (Safari), in the Sandbox Control Panel.
- [ ] Apple device is signed into a sandbox tester account.
- [ ] The storefront at the tunnel address shows the Apple Pay button on the device.
- [ ] The console is open on `localhost` in a second tab, not through the tunnel.
- [ ] Tunnel and domain have been tested within the last day, because temporary addresses change.
