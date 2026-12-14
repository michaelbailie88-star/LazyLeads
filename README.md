# LazyLeads V2

Local-business finder for Canada and the U.S., with a scored, explained lead list, a HindSited site check on every scan, a no-website mockup, a pipeline with follow-up drafts, and a CASL/CAN-SPAM-aware designed email composer.
Public landing (`/`), user app (`/app/`), owner admin (`/admin/`). $0 to host on Netlify.

## Deploy (Netlify)
1. Push this folder to your site repo (replace V1). Netlify installs `@netlify/blobs` automatically.
2. Site settings → Environment variables: `LAZYLEADS_KEY` = a long private phrase (12+ chars). Redeploy.
3. Forms: the "Request access" form is detected automatically. Submissions land in Netlify → your site → Forms → access. To get them by email: Site configuration → Notifications → Form submission notifications → Add → Email → thelazycreatorco@gmail.com.
4. Automatic codes: in Brevo, verify a sender address (Senders & IP), create an API key (SMTP & API → API keys), then in Netlify env vars set `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` (the verified address). Optional: `BREVO_SENDER_NAME` (default LazyLeads), `AUTO_CODE_LIMIT` (scans per month per new code, default 5), `AUTO_CODES_PER_DAY` (cap on new codes per day, default 40). Redeploy. Without the two required vars nothing is auto-issued (you still get the form email and can make codes by hand).
5. Paid plans (Stripe): free codes get 1 search ever (run on the server, the city only and shown in full; 10, 25 and 50 km and province or country searches need a plan) and 5 scans a month. In Stripe create two recurring Payment Links in CAD: Starter $19/month (50 searches and 50 scans) and Pro $39/month (100 searches and 150 scans). On each link set metadata `tier` = `starter` / `pro`, and send customers back to `https://YOUR-SITE/app/?paid=1` after payment. Add a webhook endpoint `https://YOUR-SITE/api/ll-stripe` for the events `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`. In Netlify env vars set `STRIPE_WEBHOOK_SECRET` (the endpoint's `whsec_...`), `STRIPE_LINK_STARTER_CA` and `STRIPE_LINK_PRO_CA` (the CAD link URLs; the older `STRIPE_LINK_STARTER` / `STRIPE_LINK_PRO` names still work). For U.S. customers make the same two links in USD ($19 and $39, same `tier` metadata) and set `STRIPE_LINK_STARTER_US` and `STRIPE_LINK_PRO_US`. The webhook reads the currency from the payment and stores it on the code; U.S. accounts are shown the USD plans. Test mode first: pay with card 4242 4242 4242 4242. When a free user runs out, the app shows both plans; payment upgrades their code automatically, and cancelling puts it back on the free plan. Codes made by hand in Admin have no tier: unlimited searches and their own scan limit.
6. HindSited proof: pick one long random phrase (24+ chars) and set it as `LAZYLEADS_SHARED_SECRET` in BOTH Netlify sites (LazyLeads and HindSited), then redeploy both. Every successful scan then also fetches HindSited's mini-audit through `/api/ll-audit` (free for a site the code scanned in the last 30 days, otherwise one scan) and shows "What's costing them customers" on the Site check tab. Optional: `HINDSITED_BASE` (default `https://hindsited.com`). Without the secret the rest of LazyLeads works and the card says the link isn't set up.
7. Open `/admin/`, sign in with the owner key, see or revoke any code (auto-issued ones are labelled with the person's name and email), or create codes by hand and send them yourself.
8. Your own use: open `/app/` and enter the owner key instead of a code (unlimited searches and scans). Fill your mailing address in Settings (it's blank in `js/config.js` by design).

## How access works
- Owner key (`x-ll-key`) = unlimited searches and scans, admin rights. Invite codes `LL-XXXX-XXXX` (`x-ll-code`) = monthly scan quota, revocable, optional expiry. Stored in Netlify Blobs store `ll-codes`. Fails closed.
- Request access: the landing form posts to Netlify Forms (your notification email) and to `/api/ll-request`, which makes one code per email address and emails it through Brevo (store `ll-requests`). The same address gets the same code re-sent, at most 3 times; a revoked code is never re-sent. Limits: honeypot, 5 requests per IP per hour, daily cap on new codes.
- Free search: `ll-search-run-background` queries OpenStreetMap on the server and stores the full result in the `ll-jobs` blob (key `job:<code>`). The free search is the city only: the function refuses a radius or a province or country search (status `gated`, nothing counted) and `ll-search-status` returns the whole city list. 10, 25 and 50 km need a plan. Paid and legacy codes search without a limit, and site scans count against the monthly quota.
- Plans: Starter $19/month (50 searches a month: 20 city, 15 at 10 km, 10 at 25 km, 5 at 50 km; 50 scans), Growth $36/month (85 searches a month: 34 city, 26 at 10 km, 17 at 25 km, 8 at 50 km; 127 scans; its Payment Link needs metadata `tier` = `growth` and the env vars `STRIPE_LINK_GROWTH_CA` / `STRIPE_LINK_GROWTH_US`; the plan only shows in the app once its link is set), Pro $39/month (100 searches a month: 40 city, 30 at 10 km, 20 at 25 km, 10 at 50 km; 150 scans), in CAD or USD via Stripe Payment Links. Each distance has its own monthly pool, and a province or country search draws from the 50 km pool. Pools reset with the calendar month, like scans.
- Weekly fresh-leads email (Starter, Growth, Pro, owner): double opt-in, stop link in every email, top 10 businesses not shown before. Scheduled Mondays 13:00 UTC (`ll-digest-cron`), stored in the `ll-digests` blob. Needs `LAZYLEADS_KEY`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`; optional `LAZYLEADS_URL`.

## What's in the app
Explained score (Need, Value, Timing, Reach, incl. a "no reviews on their site" check) · proof-based emails from HindSited findings · no-website hunter with a downloadable sample site (`js/mockup.js`) · pipeline and "Your work" sidebar (`js/pipeline-store.js`, `js/work-stats.js`) · follow-up drafts for email and DMs · brand colour picker.

## Smart setup
In Settings a user types their website and `/api/ll-brand` pulls logo, brand colour, business name, tagline, email, phone, address and a likely offer type (needs a valid key or code, costs no scans). Anything it can't find is listed so they fill it by hand.

## CASL built in
Published addresses only (never guessed) · map-listing-only emails need a user confirmation · "no solicitation" sites and do-not-contact entries blocked · sender name/business/mailing address required · opt-out line + mailto unsubscribe in every email · per-country touch limits (Canada: 2 emails per business, 4 days apart; U.S.: 3 emails, 3/5/7 days apart), 30/day pace warning · exportable consent log (address, source page, date, subject, sender). Tool, not legal advice.

## Known limits
- OpenStreetMap is the data ceiling: patchy in rural areas, rarely lists emails (those come from site scans).
- Follow-ups are drafts and reminders only; nothing is sent for the user.
- Free-search results are stored in `ll-jobs` with no expiry yet.
- Live search/scan were tested with mocked map and scan responses, not against the real services, from the build sandbox.
- Pipeline, notes and sender details live in each user's browser; clearing browser data clears it. Not synced between devices.

## Dev
`npm test`. Static files in `public/`, functions in `netlify/functions`, shared logic in `public/js`.
