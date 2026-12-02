# LazyLeads V2

Canada-wide local-business finder + CASL-aware designed email composer.
Public landing (`/`), user app (`/app/`), owner admin (`/admin/`). $0 to host on Netlify.

## Deploy (Netlify)
1. Push this folder to your site repo (replace V1). Netlify installs `@netlify/blobs` automatically.
2. Site settings → Environment variables: `LAZYLEADS_KEY` = a long private phrase (12+ chars). Redeploy.
3. Forms: the "Request access" form is detected automatically. Submissions land in Netlify → your site → Forms → access. To get them by email: Site configuration → Notifications → Form submission notifications → Add → Email → thelazycreatorco@gmail.com.
4. Automatic codes: in Brevo, verify a sender address (Senders & IP), create an API key (SMTP & API → API keys), then in Netlify env vars set `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` (the verified address). Optional: `BREVO_SENDER_NAME` (default LazyLeads), `AUTO_CODE_LIMIT` (scans per month per new code, default 5), `AUTO_CODES_PER_DAY` (cap on new codes per day, default 40). Redeploy. Without the two required vars nothing is auto-issued (you still get the form email and can make codes by hand).
5. Paid plans (Stripe): free codes get 3 searches (counted on the server) and 5 scans a month. In Stripe create two recurring Payment Links in CAD: Starter $19/month (50 scans) and Pro $49/month (300 scans). On each link set metadata `tier` = `starter` / `pro`, and send customers back to `https://YOUR-SITE/app/?paid=1` after payment. Add a webhook endpoint `https://YOUR-SITE/api/ll-stripe` for the events `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`. In Netlify env vars set `STRIPE_WEBHOOK_SECRET` (the endpoint's `whsec_...`), `STRIPE_LINK_STARTER_CA` and `STRIPE_LINK_PRO_CA` (the CAD link URLs; the older `STRIPE_LINK_STARTER` / `STRIPE_LINK_PRO` names still work). For U.S. customers make the same two links in USD ($19 and $49, same `tier` metadata) and set `STRIPE_LINK_STARTER_US` and `STRIPE_LINK_PRO_US`. The webhook reads the currency from the payment and stores it on the code; U.S. accounts are shown the USD plans. Test mode first: pay with card 4242 4242 4242 4242. When a free user runs out, the app shows both plans; payment upgrades their code automatically, and cancelling puts it back on the free plan. Codes made by hand in Admin have no tier: unlimited searches and their own scan limit.
6. HindSited proof: pick one long random phrase (24+ chars) and set it as `LAZYLEADS_SHARED_SECRET` in BOTH Netlify sites (LazyLeads and HindSited), then redeploy both. Every successful scan then also fetches HindSited's mini-audit through `/api/ll-audit` (free for a site the code scanned in the last 30 days, otherwise one scan) and shows "What's costing them customers" on the Site check tab. Optional: `HINDSITED_BASE` (default `https://hindsited.com`). Without the secret the rest of LazyLeads works and the card says the link isn't set up.
5. Open `/admin/`, sign in with the owner key, see or revoke any code (auto-issued ones are labelled with the person's name and email), or create codes by hand and send them yourself.
6. Your own use: open `/app/` and enter the owner key instead of a code (unlimited scans). Fill your mailing address in Settings (it's blank in `js/config.js` by design).

## How access works
- Owner key (`x-ll-key`) = unlimited, admin rights. Invite codes `LL-XXXX-XXXX` (`x-ll-code`) = monthly scan quota, revocable, optional expiry. Stored in Netlify Blobs store `ll-codes`. Fails closed.
- Request access: the landing form posts to Netlify Forms (your notification email) and to `/api/ll-request`, which makes one code per email address and emails it through Brevo (store `ll-requests`). The same address gets the same code re-sent, at most 3 times; a revoked code is never re-sent. Limits: honeypot, 5 requests per IP per hour, daily cap on new codes.
- Searching uses the free OpenStreetMap services straight from the user's browser; only site scans use your function and count against quota.

## Smart setup
In Settings a user types their website and `/api/ll-brand` pulls logo, brand colour, business name, tagline, email, phone, address and a likely offer type (needs a valid key or code, costs no scans). Anything it can't find is listed so they fill it by hand.

## CASL built in
Published addresses only (never guessed) · map-listing-only emails need a user confirmation · "no solicitation" sites and do-not-contact entries blocked · sender name/business/mailing address required · opt-out line + mailto unsubscribe in every email · max 2 emails per business, 4-day follow-up wait, 30/day pace warning · exportable consent log (address, source page, date, subject, sender). Tool, not legal advice.

## Known limits
- OpenStreetMap is the data ceiling: patchy in rural areas, rarely lists emails (those come from site scans).
- Live search/scan were tested with mocked map and scan responses, not against the real services, from the build sandbox.
- Data lives in each user's browser (localStorage); clearing browser data clears it. Not synced between devices.

## Dev
`npm test` (68 tests). Static files in `public/`, functions in `netlify/functions`, shared logic in `public/js`.
