# The AIME website

The public site: what AIME is, the pricing, the account signup, the $10 / $20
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

1. Create a Cloudflare Pages project from this repository with the build
   directory `site`. The same D1 database as the AIME Worker is bound as `DB`
   (the `customers` table is created on the first signup).
2. Stripe: make the two subscription prices (Personal $10, Executive $20 a
   month), and set in the Pages project:
   - `STRIPE_SECRET_KEY` (a secret),
   - `STRIPE_PRICE_PERSONAL`, `STRIPE_PRICE_EXECUTIVE` (the price ids),
   - `STRIPE_WEBHOOK_SECRET` (once the webhook below exists).
3. Stripe webhook: add an endpoint at `https://<your site>/api/stripe-webhook`
   for `checkout.session.completed`, `checkout.session.async_payment_succeeded`
   and `customer.subscription.deleted`.
4. The download button points at `download.html`, which offers the installer
   built by `desktop/` (`npx tauri build`); upload the installer and link it
   from there.
