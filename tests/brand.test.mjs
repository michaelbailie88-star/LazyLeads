import test from "node:test";
import assert from "node:assert/strict";
import { extractBrand, pickAccent, pickLogo, pickAddress, guessOffer, hsl } from "../netlify/lib/brand.mjs";
import { brand } from "../netlify/functions/ll-brand.mjs";

const HTML = `<!doctype html><html><head><title>Rivera Photo | Wedding &amp; Portrait Photography in Toronto</title>
<meta name="theme-color" content="#1e6f5c"><meta property="og:site_name" content="Rivera Photo">
<meta name="description" content="Candid wedding and portrait photography across the GTA. Booking 2027 now.">
<meta property="og:image" content="/img/hero.jpg"><link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
<script type="application/ld+json">{"@type":"LocalBusiness","name":"Rivera Photo","logo":"http://riveraphoto.ca/assets/logo.png","address":{"streetAddress":"123 King St W","addressLocality":"Toronto","addressRegion":"ON","postalCode":"M5H 1A1"}}</script></head>
<body><img class="site-logo" src="/logo.svg"><p>Photography photographer headshots. We photograph weddings. Photography is our craft.</p><a href="mailto:sam@riveraphoto.ca">sam@riveraphoto.ca</a> 416-555-0142</body></html>`;

test("brand: reads name, logo (https, not SVG), colour, tagline, address from the page", () => {
  const b = extractBrand({ html: HTML, finalUrl: "https://riveraphoto.ca/", contact: { emails: [{ email: "sam@riveraphoto.ca" }], phones: [{ phone: "+1 (416) 555-0142" }] } });
  assert.equal(b.business, "Rivera Photo"); assert.equal(b.accent, "#1e6f5c"); assert.equal(b.accentVia, "theme-color");
  assert.equal(b.logoUrl, "https://riveraphoto.ca/assets/logo.png"); assert.match(b.tagline, /^Candid wedding and portrait photography across the GTA\./);
  assert.equal(b.address, "123 King St W, Toronto, ON M5H 1A1"); assert.equal(b.email, "sam@riveraphoto.ca"); assert.equal(b.offerId, "photo"); assert.equal(b.website, "https://riveraphoto.ca");
});
test("brand: colour logic skips greys/white/black/pastels and falls back through variables then frequency", () => {
  assert.equal(pickAccent('<meta name="theme-color" content="#ffffff">', ":root{--brand-primary:#c2410c}").accent, "#c2410c");
  assert.equal(pickAccent("<style>a{color:#333}b{color:#be123c}i{color:#be123c}u{color:#eee}</style>").accent, "#be123c");
  assert.equal(pickAccent("<p>no colours</p>").accent, null);
  assert.ok(hsl("#808080").s < 0.01);
});
test("brand: SVG-only logos are reported, not used; http logos are upgraded to https", () => {
  const r = pickLogo('<img src="/logo.svg" alt="logo">', "https://a.ca/"); assert.equal(r.logoUrl, ""); assert.equal(r.svgOnly, true);
  assert.equal(pickLogo('<img src="http://a.ca/logo.png">', "https://a.ca/").logoUrl, "https://a.ca/logo.png");
});
test("brand: address from visible text, and offer only guessed when the site clearly says so", () => {
  assert.equal(pickAddress("", "Visit us\n45 Wyndham Street North, Guelph, ON N1H 4E5\nOpen daily"), "45 Wyndham Street North, Guelph, ON N1H 4E5");
  assert.equal(guessOffer("We do bookkeeping and accounting. Our bookkeeping team."), "books"); assert.equal(guessOffer("Hello world"), "");
});
test("brand function: fetches home + stylesheet through the guarded fetcher and merges contact", async () => {
  const pages = { "https://riveraphoto.ca/": `<html><head><title>Rivera Photo</title><link rel="stylesheet" href="/s.css"></head><body>Call 416-555-0142 <a href="mailto:hello@riveraphoto.ca">e</a></body></html>`, "https://riveraphoto.ca/s.css": ":root{--primary:#4338ca}" };
  const fetcher = async (u) => ({ status: 200, body: pages[String(u)] || "", finalUrl: String(u), fetchMs: 5, hops: 0 });
  const r = await brand("riveraphoto.ca", { fetcher });
  assert.equal(r.status, "ok"); assert.equal(r.accent, "#4338ca"); assert.equal(r.email, "hello@riveraphoto.ca"); assert.equal(r.business, "Rivera Photo");
  assert.equal((await brand("http://127.0.0.1/", { fetcher })).status, "bad_url");
  assert.equal((await brand("https://down.example.ca/", { fetcher: async () => { throw new Error("boom"); } })).status, "unreachable");
  assert.equal((await brand("not a url ::")).status, "bad_url");
});

test("brand: lists the sites your site links to as your work (only ones that load, one per site, no socials/platforms/own pages)", async () => {
  const HOME = `<html><head><title>The Lazy Creator Company</title></head><body>
    <a href="/work/omniflow-ai">How I Built It</a><a href="https://thelazycreatorcompany.com/work/lazyleads">own page</a>
    <a href="https://omniflowai.org">Try OmniFlow AI →</a><a href="https://hindsited.com/">Run My Free Scan</a><a href="https://www.hindsited.com/">same site, www</a><a href="https://hindsited.com/pricing">Check My Website Free</a>
    <a href="https://lazyleads.net">Get My Free Search →</a><a href="https://creativeacousticsltd.netlify.app/">Creative Acoustics</a>
    <a href="https://dead.example.ca/">Gone</a><a href="https://linkedin.com/in/me">in</a><a href="https://www.facebook.com/x">fb</a><a href="https://app.netlify.com/">badge</a>
    <a href="mailto:me@tlcc.ca">mail</a><a href="tel:+15195550100">tel</a><a href="javascript:void(0)">x</a><a href="#top">top</a><a href="https://sub.thelazycreatorcompany.com/">sub</a></body></html>`;
  const site = (title, desc) => `<html><head><title>${title}</title><meta name="description" content="${desc}"></head><body>x</body></html>`;
  const pages = {
    "https://thelazycreatorcompany.com/": HOME,
    "https://omniflowai.org/": site("OmniFlow AI | One idea in, every platform out", "Turns one idea into posts, short videos and ad kits. Free to try."),
    "https://hindsited.com/": site("HindSited", "A free website check that shows what to fix."),
    "https://lazyleads.net/": site("LazyLeads", "Finds local businesses that need what you sell."),
    "https://creativeacousticsltd.netlify.app/": site("Creative Acoustics Ltd.", "A luthier's showcase site."),
  };
  const asked = [];
  const fetcher = async (u) => { const k = String(u); asked.push(k); if (!pages[k]) throw new Error("down"); return { status: 200, body: pages[k], finalUrl: k, fetchMs: 5, hops: 0 }; };
  const r = await brand("thelazycreatorcompany.com", { fetcher });
  assert.deepEqual(r.work.map((w) => w.url), ["https://omniflowai.org", "https://hindsited.com", "https://lazyleads.net", "https://creativeacousticsltd.netlify.app"]);
  assert.deepEqual(r.work.map((w) => w.name), ["OmniFlow AI", "HindSited", "LazyLeads", "Creative Acoustics Ltd."]);
  assert.equal(r.work[2].blurb, "Finds local businesses that need what you sell.");
  assert.ok(asked.every((u) => !/linkedin|facebook|netlify\.com|sub\.thelazy/.test(u)), "never fetches socials, platform badges or its own subdomains");
  assert.equal(asked.filter((u) => /hindsited/.test(u)).length, 1, "one fetch per site");
  // a site that links to nothing gives an empty list, never an error
  const bare = await brand("riveraphoto.ca", { fetcher: async (u) => ({ status: 200, body: "<html><head><title>R</title></head><body>hi</body></html>", finalUrl: String(u), fetchMs: 1, hops: 0 }) });
  assert.deepEqual(bare.work, []);
  // at most 8 sites
  const many = `<html><body>${Array.from({ length: 20 }, (_, i) => `<a href="https://site${i}.example.ca/">s${i}</a>`).join("")}</body></html>`;
  const m = await brand("big.example.com", { fetcher: async (u) => ({ status: 200, body: String(u).includes("big.") ? many : site("S", "d"), finalUrl: String(u), fetchMs: 1, hops: 0 }) });
  assert.equal(m.work.length, 8);
});
