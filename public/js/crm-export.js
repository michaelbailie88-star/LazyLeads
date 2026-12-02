// CRM hand-off: UTF-8 CSV files in four layouts.
//   full      - LazyLeads Full Audit & Consent Log (everything, including where each email came from and when you emailed)
//   hubspot   - HubSpot contacts + deals, one file (Import > File from computer > One file > Multiple objects)
//   pipedrive - Pipedrive leads (Leads Inbox > Import)
//   zoho      - Zoho CRM leads (Leads > Import)
// CSV rules (RFC 4180): every cell quoted, quotes doubled, CRLF between rows; commas and line breaks stay inside their cell.
// A byte-order mark goes first so Excel opens accents correctly.
// People who unsubscribed or are on the do-not-contact list are left out of the CRM presets (a CRM would put them back
// into someone's outreach); they stay in the Full Audit file, marked, because that's the compliance record.

const BOM = "﻿";
// A cell that starts with = + - @ (or a tab / carriage return) can run as a formula when the file is opened in a
// spreadsheet. Phone numbers and plain numbers (+1 519 822 4410, -3.5) are safe and kept as they are.
const SAFE_NUMBERISH = /^[+-]?[\d\s().\-/]+$/;
export function cell(v) {
  let t = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(t) && !SAFE_NUMBERISH.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}
export const toCsv = (head, rows) => BOM + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

// ---------------------------------------------------------------- shared lookups
export function splitName(full) {
  const parts = String(full || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first: "", last: "" };
  if (parts.length === 1) return { first: parts[0], last: "" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}
const DO_NOT_CONTACT = new Set(["Unsubscribed"]);
// rec: { lead, score, enrich, meta, audit, emails[], phone, log[], suppressed }
const person = (rec) => { const p = rec.enrich && Array.isArray(rec.enrich.people) ? rec.enrich.people.find((x) => x && x.name) : null; return p ? p.name : ""; };
const site = (rec) => (rec.enrich && (rec.enrich.finalUrl || rec.enrich.site)) || rec.lead.website || "";
const status = (rec) => (rec.meta && rec.meta.status) || "New";
const emailLog = (rec) => (rec.log || []).filter((r) => r && r.type === "email").sort((a, b) => String(a.sentAt).localeCompare(String(b.sentAt)));
const blocked = (rec) => !!rec.suppressed || DO_NOT_CONTACT.has(status(rec));
const topIssue = (rec) => (rec.audit && Array.isArray(rec.audit.topIssues) && rec.audit.topIssues[0]) || null;
const address = (l) => [l.street, l.city, l.province, l.postcode].filter(Boolean).join(", ");
const date = (iso) => (iso ? String(iso).slice(0, 10) : "");
// Where the address was published and when we first emailed it (the proof CASL / CAN-SPAM records rely on).
function consentSource(rec) {
  const first = emailLog(rec)[0];
  if (first) return { url: first.sourceUrl || "", basis: first.basis || "", at: first.sentAt || "" };
  const e = (rec.emails || [])[0] ? String(rec.emails[0]).toLowerCase() : "";
  const hit = e && rec.enrich && Array.isArray(rec.enrich.emails) ? rec.enrich.emails.find((x) => String(x.email).toLowerCase() === e) : null;
  if (hit) { let url = ""; try { url = new URL(hit.page || "/", site(rec)).href; } catch { url = site(rec); } return { url, basis: "published on their site", at: "" }; }
  return { url: "", basis: "", at: "" };
}

// ---------------------------------------------------------------- presets
// HubSpot internal values (accepted on import for these dropdowns).
const HS_LEAD_STATUS = { New: "NEW", Emailed: "ATTEMPTED_TO_CONTACT", Called: "ATTEMPTED_TO_CONTACT", Replied: "CONNECTED", Meeting: "OPEN_DEAL", Won: "OPEN_DEAL", "Not interested": "UNQUALIFIED" };
const HS_DEAL_STAGE = { Replied: "appointmentscheduled", Meeting: "presentationscheduled", Won: "closedwon", "Not interested": "closedlost" };
const ZOHO_STATUS = { New: "Not Contacted", Emailed: "Attempted to Contact", Called: "Attempted to Contact", Replied: "Contacted", Meeting: "Pre-Qualified", Won: "Pre-Qualified", "Not interested": "Not Qualified" };

export const PRESETS = {
  full: {
    label: "LazyLeads Full Audit & Consent Log", file: "lazyleads-full-audit", includeBlocked: true,
    head: ["Business", "Category", "Website", "Email", "Phone", "Address", "City", "Province/State", "Lead score", "Tier", "Outreach status", "Emails sent", "First emailed", "Last emailed",
      "Email source page", "Consent basis", "Do not contact", "HindSited mobile speed", "HindSited top problem", "Problem severity", "HindSited issues found", "HindSited checked", "HindSited full audit", "Notes"],
    row: (rec) => {
      const l = rec.lead, m = rec.meta || {}, log = emailLog(rec), src = consentSource(rec), t = topIssue(rec), a = rec.audit;
      return [l.name, l.catLabel, site(rec), (rec.emails || []).join("; "), rec.phone, address(l), l.city, l.province, rec.score ? rec.score.total : "", rec.score ? rec.score.tier : "",
        status(rec), log.length || m.emailCount || 0, log[0] ? log[0].sentAt : "", log.length ? log[log.length - 1].sentAt : (m.emailedAt || ""),
        src.url, src.basis, blocked(rec) ? "Yes" : "No",
        a && a.mobileSpeedScore != null ? a.mobileSpeedScore : "", t ? t.plainEnglish : "", t ? t.severity : "", a ? (a.issueCount || (a.topIssues || []).length) : "", a ? date(a.checkedAt) : "", a ? a.fullScanUrl || "" : "", m.notes || ""];
    },
  },
  hubspot: {
    label: "HubSpot (contacts + deals)", file: "lazyleads-hubspot",
    head: ["Email", "First Name", "Last Name", "Company Name", "Phone Number", "Website URL", "City", "State/Region", "Lifecycle Stage", "Lead Status", "Deal Name", "Deal Stage", "Pipeline", "Close Date", "Notes"],
    row: (rec) => {
      const l = rec.lead, n = splitName(person(rec)), st = status(rec), stage = HS_DEAL_STAGE[st] || "";
      const close = st === "Won" || st === "Not interested" ? date((rec.meta && rec.meta.statusAt) || new Date().toISOString()) : "";
      return [(rec.emails || [])[0] || "", n.first, n.last, l.name, rec.phone, site(rec), l.city, l.province, "lead", HS_LEAD_STATUS[st] || "NEW",
        stage ? `${l.name} - website` : "", stage, stage ? "default" : "", close, noteLine(rec)];
    },
  },
  pipedrive: {
    label: "Pipedrive (leads)", file: "lazyleads-pipedrive",
    head: ["Lead title", "Organization name", "Organization address", "Person name", "Person email", "Person phone", "Website", "Lead source", "Labels", "Note"],
    row: (rec) => {
      const l = rec.lead, t = topIssue(rec);
      return [`${l.name} - website`, l.name, address(l), person(rec), (rec.emails || [])[0] || "", rec.phone, site(rec), "LazyLeads", [status(rec), t && t.severity === "high" ? "Hot" : ""].filter(Boolean).join(", "), noteLine(rec)];
    },
  },
  zoho: {
    label: "Zoho CRM (leads)", file: "lazyleads-zoho",
    head: ["Company", "First Name", "Last Name", "Email", "Phone", "Website", "City", "State", "Industry", "Lead Source", "Lead Status", "Description"],
    // Zoho requires Last Name on every lead: with no named person, the business name stands in.
    row: (rec) => {
      const l = rec.lead, n = splitName(person(rec));
      return [l.name, n.first, n.last || l.name, (rec.emails || [])[0] || "", rec.phone, site(rec), l.city, l.province, l.catLabel, "LazyLeads", ZOHO_STATUS[status(rec)] || "Not Contacted", noteLine(rec)];
    },
  },
};

// One short line for CRM notes: the HindSited proof and the user's own notes.
function noteLine(rec) {
  const t = topIssue(rec), a = rec.audit, bits = [];
  if (t) bits.push(`HindSited: ${t.plainEnglish}`);
  if (a && a.mobileSpeedScore != null) bits.push(`phone speed ${a.mobileSpeedScore}/100`);
  if (a && a.fullScanUrl) bits.push(a.fullScanUrl);
  if (rec.meta && rec.meta.notes) bits.push(String(rec.meta.notes));
  return bits.join(" | ");
}

// Returns { filename, text, count, skipped } - skipped = people left out because they opted out / are on do-not-contact.
export function exportCsv(presetId, records, { now = new Date() } = {}) {
  const p = PRESETS[presetId];
  if (!p) throw new Error("Unknown export: " + presetId);
  const keep = p.includeBlocked ? records : records.filter((r) => !blocked(r));
  return { filename: `${p.file}-${now.toISOString().slice(0, 10)}.csv`, text: toCsv(p.head, keep.map(p.row)), count: keep.length, skipped: records.length - keep.length };
}
