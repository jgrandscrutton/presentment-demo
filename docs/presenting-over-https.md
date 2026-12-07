# Presenting Apple Pay over HTTPS

Apple Pay only shows on a secure (HTTPS) page, in Safari, on an Apple device that can pay. On plain `http://localhost` it does not show, so do not promise it from the local demo. Read this before you plan to show Apple Pay.

This guide covers Safari only. It makes no claim about other browsers.

## What needs HTTPS

| Wallet | Where it shows | Requirement |
| --- | --- | --- |
| Apple Pay | Storefront express area (device page and basket) and checkout payment | Safari on an Apple device that can pay, on an HTTPS page. The storefront checks the page address before it offers the button, so on `localhost` the button stays hidden. Where it is not offered, the wallet area says: "Apple Pay appears in Safari on Apple devices, on secure (HTTPS) pages." |
| Google Pay | Storefront express area and checkout payment | Needs a secure page. `localhost` counts as secure, but in the last rehearsal the button did not show on `localhost`. Check it on the presenting computer before you promise it. Over a tunnel, the page must be HTTPS. |
| PayPal | Storefront and console | Works on `localhost`. |

Apple Pay does not show in **Run a payment** in the console. The runner offers card and PayPal only. Show Apple Pay in the storefront, where it sits with the express checkout buttons.

## Mac checklist

Confirm each of these before the session:

- [ ] A tunnel tool is installed and tested. The demo does not install one. Use a tool your organisation allows.
- [ ] The presenting Mac uses Safari.
- [ ] An Apple Pay-capable device is ready: a Mac that can pay with Apple Pay, or an iPhone or Apple Watch paired to it.
- [ ] That device is signed in to an Apple sandbox tester account, not a personal Apple ID.
- [ ] The tunnel's domain is listed under **Web Domains (Safari)** in the Sandbox Control Panel. Enter the domain only, with no path.
- [ ] The console is open at `http://localhost:3000/demo/payments` in a second tab on the presenting Mac.
- [ ] The tunnel and domain were tested within the last day. Temporary addresses change.

## Option A: show the storefront over a tunnel

Use this when you need Apple Pay on a device.

1. Start the app as usual (`npm start`).
2. Start your tunnel from an HTTPS address to the main app port (`PORT`, default `3000`). Do not use the webhook port.
3. Register the exact domain in the Sandbox Control Panel (see below).
4. On the device, open the storefront at the tunnel address in Safari, and go to checkout.
5. Keep the console on the presenting Mac. Open it from the **Merchant console** menu in the header, on `http://localhost:3000`, in a second tab. Its menu links open in the console tab, and repeat clicks reuse it.
   - Do not open the console through the tunnel address. A tunnel that sends forwarding headers (ngrok and cloudflared do) gets a 403 page: "The merchant console runs on the presenting computer."
   - On the tunnel address the presenter bar shows the note "The merchant console runs on the presenting computer." instead of a console link. The header has no **Merchant console** menu.

Use a tunnel that sends forwarding headers, and never tunnel the console's port. A relay that adds no forwarding headers and keeps a `localhost` Host can look like the presenting computer, so the console would not refuse it.

## Option B: show Apple Pay without a device

You cannot show a real Apple Pay sheet without a device. Describe the flow. Show the storefront on `localhost`, where the wallet area explains when Apple Pay appears, with the card and PayPal options. Do not show a payment you have not run.

## Sandbox set-up for Apple Pay

These steps summarise Braintree's documentation for this build. Check the live Braintree documentation before a customer-facing session.

1. **Register the web domain.** In the Sandbox Control Panel, open the gear icon, then **Account Settings**, then **Payment Methods**, then **Apple Pay Options**, then **Web Domains (Safari)**. Select **+ Add** and enter the exact domain of the tunnel, with no path. A different subdomain counts as a different domain.
2. **Sign the device in to a sandbox tester account.** Use an Apple sandbox tester account, and Apple sandbox test cards on that device.
3. **Fraud tools.** Basic fraud tools are not compatible with Apple Pay. Premium fraud tools are. If you show fraud screening in the same session, check that Apple Pay still works.
4. **The association file** (the domain-verification file) is described for production only. Do not promise that the Sandbox needs it.

## Google Pay

- Enable Google Pay in the Sandbox Control Panel: gear icon, then **Account Settings**, then **Payment Methods**, and turn on Google Pay.
- The storefront's Google Pay flow uses GBP. Storefront sales are not recorded in the console's Activity page.
- In production, Google Pay also needs a Google merchant ID (`GOOGLE_PAY_MERCHANT_ID`). The Sandbox does not need it.
