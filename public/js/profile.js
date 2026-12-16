// The sender's profile: who is emailing, what they offer, and what proof they show. Stored in the browser.
import { SENDER, LIVE_SITES, CASE_STUDIES } from "./config.js";
import { hexOk } from "./util.js";

export const SWATCHES = [["#0b1020", "Midnight"], ["#0f766e", "Teal"], ["#4338ca", "Indigo"], ["#c2410c", "Burnt orange"], ["#15803d", "Forest"], ["#be123c", "Crimson"],
  ["#1e3a8a", "Navy"], ["#0369a1", "Ocean"], ["#0e7490", "Cyan"], ["#047857", "Emerald"], ["#4d7c0f", "Moss"], ["#b45309", "Gold"], ["#dc2626", "Red"], ["#db2777", "Pink"], ["#7e22ce", "Purple"], ["#334155", "Slate"], ["#1f2937", "Charcoal"], ["#78350f", "Brown"]];

// Offer presets. scan = the pitch is built around a website check (HindSited). Tokens: {business} {city} {category} (singular) {categories} (as listed, plural) {host} {me} {mybiz}
export const OFFERS = [
  { id: "web", label: "Websites & online presence", scan: true,
    subject: "A quick idea for {business}", subjectNoSite: "A website for {business}?",
    pitch: ["I build and fix websites for local businesses, start to finish.", "If it would help, reply and I'll tell you what I'd change first and what it would cost. No pressure either way."],
    pitchNoSite: ["These days most people look a business up on their phone before they call. A simple, fast site with your services, photos of your work, a tap-to-call button and a contact form puts you in front of them.", "I build sites like that for local businesses, and I'm happy to show you what one for {business} could look like and what it would cost. No pressure either way."],
    bullets: [], callPitch: "I build websites for local businesses" },
  { id: "marketing", label: "Local marketing & SEO", scan: true,
    subject: "Getting {business} found on Google", subjectNoSite: "Getting {business} found online",
    pitch: ["I help local businesses show up when people nearby search for what they do: Google profile, website basics, reviews and simple local ads.", "Reply and I'll send a short list of the quickest wins for {business}."],
    pitchNoSite: ["Most customers check Google before they call. I help local businesses get found there with a proper website, a tidy Google profile and reviews.", "Reply and I'll send a short list of the quickest wins for {business}."],
    bullets: ["A tidy, complete Google Business Profile", "A fast website that ranks for what you actually do", "A simple way to collect more reviews"], callPitch: "I help local businesses get found on Google" },
  { id: "photo", label: "Photography & video", scan: false,
    subject: "Fresh photos for {business}", subjectNoSite: "Fresh photos for {business}",
    pitch: ["I'm a local photographer and videographer who works with {categories}. Real photos of your work, your team and your space make a big difference on your website and social pages.", "If you're interested, reply and I'll send a few examples and simple pricing."],
    bullets: ["A half-day shoot with edited, ready-to-post images", "Short vertical videos for social", "Usable on your website, Google profile and print"], callPitch: "I shoot photos and video for local businesses" },
  { id: "books", label: "Bookkeeping & admin", scan: false,
    subject: "Help with the books at {business}", subjectNoSite: "Help with the books at {business}",
    pitch: ["I do bookkeeping and admin for {categories} so owners get their evenings back: invoicing, receipts, payroll prep and tidy month-end reports.", "If that sounds useful, reply and we can set up a short call."],
    bullets: ["Monthly books, reconciled and on time", "Invoicing and chasing late payers", "Clean records ready for your accountant"], callPitch: "I handle bookkeeping for small businesses" },
  { id: "services", label: "Cleaning & property services", scan: false,
    subject: "Service for {business}", subjectNoSite: "Service for {business}",
    pitch: ["I run a local service company that works with {categories} in {city}. We're reliable, insured and easy to schedule.", "If you'd like a quote, reply with a good time to talk."],
    bullets: ["Free, no-obligation quote", "Flexible scheduling around your hours", "Insured and fully equipped"], callPitch: "I run a local services company" },
  { id: "custom", label: "Something else (write your own)", scan: false,
    subject: "Quick note for {business}", subjectNoSite: "Quick note for {business}",
    pitch: ["I'd like to tell you briefly what I do and how it could help {business}.", "If you're interested, just reply."],
    bullets: [], callPitch: "I work with local businesses" },
];
export const offerById = (id) => OFFERS.find((o) => o.id === id) || OFFERS[0];

export const emptyProfile = () => ({
  name: "", business: "", email: "", phone: "", website: "", address: "", tagline: "",
  accent: SWATCHES[0][0], logoUrl: "",
  offerId: "web", subject: "", pitch: "", bullets: "", ctaLabel: "Reply to this email", ctaUrl: "",
  work: [], cases: [], attested: false, attestedAt: null,
  senderCountry: "", regionMode: "CA_CASL", usTouches: 3, notifyOpen: true,
  // senderCountry: "" = read from the address; regionMode and usTouches: rules mode and 3 or 4 emails in U.S. mode; notifyOpen: email me once when a prospect opens the HindSited report I sent
});

// Seeded from config.js for the owner account.
export function ownerProfile() {
  const o = offerById("web");
  return { ...emptyProfile(), name: SENDER.name, business: SENDER.business, email: SENDER.email, phone: SENDER.phone, website: SENDER.site, address: SENDER.address,
    tagline: "Websites, games and apps that bring you customers. Built by one person, start to finish.", accent: "#0f766e", offerId: "web",
    pitch: "I build websites, games and apps on my own, start to finish, out of Guelph, Ontario.\n\nIf you'd like me to fix any of this, reply and I'll tell you what it would take. No pressure either way.",
    bullets: "Websites: Starter $500 (1 to 3 pages), Business $1,250 (up to 6 pages), Site + Game $2,250 (up to 10 pages and a branded game)\nBranded games from $750, custom apps from $1,500\nReady in about 1 to 2 weeks, with a 50% deposit and the rest at launch\nYou review and request changes before anything goes live",
    work: LIVE_SITES.map((s) => ({ name: s.name, url: s.url, blurb: s.blurb || "" })), cases: CASE_STUDIES.map((c) => ({ name: c.name, url: c.url })) };
}

export const effective = (p) => {
  const o = offerById(p.offerId);
  return {
    offer: o,
    subject: (p.subject || "").trim() || o.subject,
    pitch: (p.pitch || "").trim() ? p.pitch.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean) : o.pitch,
    pitchNoSite: o.scan && !(p.pitch || "").trim() ? o.pitchNoSite : ((p.pitch || "").trim() ? p.pitch.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean) : o.pitch),
    bullets: (p.bullets || "").trim() ? p.bullets.split("\n").map((x) => x.trim()).filter(Boolean) : o.bullets,
  };
};

const isEmail = (s) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(String(s || "").trim());
const isHttps = (s) => /^https:\/\/[^\s]+$/i.test(String(s || "").trim());
// What must be true before any email can be copied or opened. CASL needs identification, a mailing address and a contact route.
export function profileProblems(p) {
  const out = [];
  if (!String(p.name || "").trim()) out.push({ field: "name", text: "Your name" });
  if (!String(p.business || "").trim()) out.push({ field: "business", text: "Your business name" });
  if (!isEmail(p.email)) out.push({ field: "email", text: "A reply-to email address" });
  if (String(p.address || "").trim().length < 12 || !/\d/.test(p.address)) out.push({ field: "address", text: "Your mailing address (street, city, province, postal code). CASL requires it in every email" });
  if (!p.attested) out.push({ field: "attested", text: "Confirm the sending rules below" });
  if (p.logoUrl && !isHttps(p.logoUrl)) out.push({ field: "logoUrl", text: "Logo link must start with https://" });
  if (p.accent && !hexOk(p.accent)) out.push({ field: "accent", text: "Brand colour must look like #0b1020" });
  if (p.ctaUrl && !isHttps(p.ctaUrl) && !/^mailto:/i.test(p.ctaUrl)) out.push({ field: "ctaUrl", text: "Button link must start with https://" });
  for (const w of [...(p.work || []), ...(p.cases || [])]) if (w.url && !isHttps(w.url)) { out.push({ field: "work", text: `"${w.name || w.url}" link must start with https://` }); break; }
  return out;
}
export const profileComplete = (p) => profileProblems(p).length === 0;
