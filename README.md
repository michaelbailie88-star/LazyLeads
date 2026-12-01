# LazyLeads V2

Canada-wide local-business finder + CASL-aware designed email composer.
Public landing (`/`), user app (`/app/`), owner admin (`/admin/`). $0 to host on Netlify.

## Deploy (Netlify)
1. Push this folder to your site repo (replace V1). Netlify installs `@netlify/blobs` automatically.
2. Site settings → Environment variables: `LAZYLEADS_KEY` = a long private phrase (12+ chars). Redeploy.
3. Forms: the "Request access" form is detected automatically. Submissions land in Netlify → your site → Forms → access. To get them by email: Site configuration → Notifications → Form submission notifications → Add → Email → thelazycreatorco@gmail.com.
4. Automatic codes: in Brevo, verify a sender address (Senders & IP), create an API key (SMTP & API → API keys), then in Netlify env vars set `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` (the verified address). Optional: `BREVO_SENDER_NAME` (default LazyLeads), `AUTO_CODE_LIMIT` (scans per month per new code, default 5), `AUTO_CODES_PER_DAY` (cap on new codes per day, default 40). Redeploy. Without the two required vars nothing is auto-issued (you still get the form email and can make codes by hand).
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
`npm test` (61 tests). Static files in `public/`, functions in `netlify/functions`, shared logic in `public/js`.
