// Bring-your-own-key AI helper. The user pastes their own free Gemini or Groq key; it is kept only in this browser's
// storage for this account, and requests go from the browser straight to Google or Groq. The key never touches
// LazyLeads' server, and there is no AI cost to us. The AI only drafts ONE optional personal opening line: it never
// writes the subject, the opt-out, the sender details or the address, so the legal parts of an email can't be changed by it.

export const PROVIDERS = {
  gemini: {
    id: "gemini", label: "Google Gemini", keyHint: "Starts with AIza", keyRe: /^AIza[0-9A-Za-z_\-]{20,}$/, model: "gemini-2.0-flash",
    getKeyUrl: "https://aistudio.google.com/app/apikey", host: "generativelanguage.googleapis.com",
    url: (model) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
  },
  groq: {
    id: "groq", label: "Groq", keyHint: "Starts with gsk_", keyRe: /^gsk_[0-9A-Za-z]{20,}$/, model: "llama-3.3-70b-versatile",
    getKeyUrl: "https://console.groq.com/keys", host: "api.groq.com",
    url: () => "https://api.groq.com/openai/v1/chat/completions",
  },
};
export const PROVIDER_IDS = Object.keys(PROVIDERS);
export const MAX_LINE = 240;

// ---- keys: browser storage only, per account ---------------------------------------------------------------
const kName = (account, provider) => `lazyleads:byok:${account || "owner"}:${provider}`;
export function keyStore(storage, account) {
  const ok = (p) => PROVIDERS[p] ? p : null;
  return {
    get(p) { try { return (ok(p) && storage.getItem(kName(account, p))) || ""; } catch { return ""; } },
    set(p, key) { if (!ok(p)) return false; const k = String(key || "").trim(); if (!PROVIDERS[p].keyRe.test(k)) return false; try { storage.setItem(kName(account, p), k); return true; } catch { return false; } },
    clear(p) { try { if (ok(p)) storage.removeItem(kName(account, p)); } catch { /* ignore */ } },
    // the provider to use: the saved preference if it has a key, otherwise whichever has one
    pick(preferred) { const order = [preferred, ...PROVIDER_IDS].filter(ok); for (const p of order) if (this.get(p)) return p; return null; },
  };
}
export const maskKey = (k) => { k = String(k || ""); return k.length <= 8 ? "••••" : k.slice(0, 4) + "••••••" + k.slice(-3); };
export const validKey = (p, k) => !!(PROVIDERS[p] && PROVIDERS[p].keyRe.test(String(k || "").trim()));

// ---- requests ----------------------------------------------------------------------------------------------
export function buildRequest(provider, key, { system = "", prompt = "", model = "", maxTokens = 160, temperature = 0.7 } = {}) {
  const P = PROVIDERS[provider]; if (!P) throw new Error("Unknown AI provider.");
  const m = model || P.model;
  if (provider === "gemini") {
    return { url: P.url(m), init: { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: maxTokens, temperature } }) } };
  }
  return { url: P.url(m), init: { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({ model: m, max_tokens: maxTokens, temperature, messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }] }) } };
}
export function parseResponse(provider, json) {
  try {
    if (provider === "gemini") { const c = json && json.candidates && json.candidates[0]; return (c && c.content && c.content.parts || []).map((p) => p.text || "").join("").trim(); }
    return String(json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content || "").trim();
  } catch { return ""; }
}
export function friendlyError(status, provider) {
  const name = (PROVIDERS[provider] || {}).label || "the AI service";
  if (status === 400) return `${name} refused the request. Check the key is for ${name}.`;
  if (status === 401 || status === 403) return `${name} didn't accept the key. Paste it again from ${name}.`;
  if (status === 429) return `${name}'s free limit was reached for now. Try again in a minute.`;
  if (status >= 500) return `${name} is having trouble right now. Try again in a minute.`;
  return `${name} couldn't answer (${status}).`;
}
export async function ask({ provider, key, system, prompt, model, maxTokens, temperature, fetcher = fetch, signal }) {
  if (!PROVIDERS[provider]) return { ok: false, error: "Pick Gemini or Groq in Settings first." };
  if (!validKey(provider, key)) return { ok: false, error: `Add your ${PROVIDERS[provider].label} key in Settings first.` };
  const { url, init } = buildRequest(provider, String(key).trim(), { system, prompt, model, maxTokens, temperature });
  let r, j;
  try { r = await fetcher(url, { ...init, signal }); j = await r.json().catch(() => ({})); } catch { return { ok: false, error: "Couldn't reach the AI service. Check your connection." }; }
  if (!r.ok) return { ok: false, status: r.status, error: friendlyError(r.status, provider) };
  const text = parseResponse(provider, j);
  return text ? { ok: true, text } : { ok: false, error: "The AI sent back nothing usable. Try again." };
}

// ---- the one job: a personal opening line -------------------------------------------------------------------
// Only public facts about the business go in. The model is told to stay factual and never invent.
export function openerPrompt({ lead = {}, audit = null, profile = {}, hook = "" } = {}) {
  const facts = [
    lead.name && `Business: ${lead.name}`, lead.catLabel && `Type: ${lead.catLabel}`, lead.city && `Place: ${[lead.city, lead.province].filter(Boolean).join(", ")}`,
    lead.website && `Website: ${lead.website}`, hook && `One real problem found on their site: ${hook}`,
    audit && audit.platform && `Site built with: ${audit.platform}`,
  ].filter(Boolean).join("\n");
  const system = "You write one short, warm, specific opening sentence for a cold email from a small local web studio to a small business owner. Plain words, no hype, no flattery, no emoji, no exclamation marks. Never invent facts, numbers, awards or reviews: use only the facts given. Do not mention that you are an AI. Do not include a greeting, a subject, a sign-off, a link, or any offer. Reply with the sentence only.";
  const prompt = `Facts about the business:\n${facts || "(none)"}\n\nSender: ${[profile.name, profile.business].filter(Boolean).join(", ") || "a local web designer"}.\nWrite the opening sentence (under 30 words).`;
  return { system, prompt };
}

// Whatever the model returns is treated as untrusted text: one plain sentence, no links, no markup.
export function cleanLine(text) {
  let t = String(text || "").replace(/<[^>]*>/g, " ").replace(/https?:\/\/\S+|www\.\S+/gi, "").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  t = t.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").replace(/^(?:subject|hi|hello|hey|dear)\b[^.!?]*[:,]\s*/i, "").trim();
  const first = t.match(/^.{1,}?[.!?](?=\s|$)/); if (first) t = first[0];
  t = t.replace(/!+$/, ".");
  if (t.length > MAX_LINE) t = t.slice(0, MAX_LINE).replace(/\s+\S*$/, "").replace(/[,;:\-–]+$/, "") + ".";
  return t.length >= 12 ? t : "";
}

export async function draftOpener({ provider, key, lead, audit, profile, hook, fetcher, signal, model }) {
  const { system, prompt } = openerPrompt({ lead, audit, profile, hook });
  const r = await ask({ provider, key, system, prompt, model, maxTokens: 120, temperature: 0.7, fetcher, signal });
  if (!r.ok) return r;
  const line = cleanLine(r.text);
  return line ? { ok: true, line } : { ok: false, error: "The AI's answer wasn't usable. Try again, or write the line yourself." };
}
