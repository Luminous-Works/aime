# The AIME website

The public site: what AIME is, the pricing, the account signup, the $10
checkout, and the download. Plain HTML, one small function per API route: no
build step.

```
index.html          landing: what it does, before/after, pricing, download, FAQ
join.html           create an account (name, email, password, plan)
download.html       the Windows download and how to install
welcome.html        after a payment
terms.html          terms of service
privacy.html        privacy policy
refunds.html        refund policy
eula.html           the end user licence agreement (the master text, as published)
functions/api/
  signup.js         POST /api/signup    { name, email, password, plan } -> the customers table
  checkout.js       POST /api/checkout  { plan, email } -> a Stripe Checkout URL
  stripe-webhook.js POST /api/stripe-webhook  Stripe events -> the customer's plan
assets/             the app icon, real screenshots, the demo video
```

## Running it

Open `index.html` in a browser, or serve the folder:

```sh
npx serve site
```

The API routes only run where the Functions runtime does (Cloudflare Pages, or
`npx wrangler pages dev site` with a D1 binding).

## Going live

### Where the site runs

The site's API routes (signup, checkout, webhooks) are Cloudflare Pages
Functions, so they need a **Pages** project, not the Worker project that runs
AIME itself. From the repo root:

```powershell
npx wrangler pages project create aime-site --production-branch feat/dashboard-polish
(cd site && npx wrangler pages deploy . --project-name aime-site)
```

In the Pages project, bind the same D1 database the Worker uses as `DB`
(Settings -> Bindings -> D1 database, name `DB`, database `aime`).

### Where a key goes

A key is never written in the code or committed. It is stored on the platform,
under the project's Settings -> Variables and secrets, as a **secret** (encrypted,
readable only by the running site) - that is the dialog in the Cloudflare
dashboard: Key = the name, Value = the key, Secret ticked, Add.

Locally the same names go in a `.dev.vars` file at the repo root (git ignores it).

### The names the site reads

| Name | Secret? | From |
|---|---|---|
| `STRIPE_SECRET_KEY` | yes | Stripe -> Developers -> API keys (use the test key `sk_test_...` first) |
| `STRIPE_PRICE_PERSONAL` | no | Stripe -> Products -> a $10/month recurring price |
| `STRIPE_WEBHOOK_SECRET` | yes | Stripe -> Developers -> Webhooks -> the endpoint's signing secret |
| `PAYPAL_CLIENT_ID` | no | PayPal developer -> Apps & Credentials -> your app |
| `PAYPAL_CLIENT_SECRET` | yes | the same app (the Secret beside the client id) |
| `PAYPAL_ENV` | no | `sandbox` while testing, `live` when real |
| `PAYPAL_PLAN_PERSONAL` | no | PayPal -> a $10/month subscription plan's id (`P-...`) |
| `PAYPAL_WEBHOOK_ID` | yes | PayPal -> the webhook you add for the site |

### Webhooks

- Stripe: add `https://<your site>/api/stripe-webhook` for
  `checkout.session.completed`, `checkout.session.async_payment_succeeded` and
  `customer.subscription.deleted`.
- PayPal: add `https://<your site>/api/paypal-webhook` for the
  `BILLING.SUBSCRIPTION.*`, `PAYMENT.SALE.COMPLETED` and `PAYMENT.CAPTURE.COMPLETED`
  (a pack of extra replies) events.

### After a payment

`node scripts/new-customer.mjs` (from the project folder) sets up the AIME each paying
customer bought and writes to them. `--list` shows who is waiting, `--watch` keeps looking.

### The download

The download button points at `download.html`, which offers the installer
built by `desktop/` (`npx tauri build`); upload the installer and link it from
there.
