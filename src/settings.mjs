// src/settings.mjs - URL settings for Just Use This Model (v1 format).
//
// ALL user settings live in the URL. There is no database and no server
// state: a link fully describes the picks it shows, forever. This module
// is shared verbatim by the browser UI and the server-side (build-time)
// renderer, so both always interpret a URL identically.
//
// v1 parameter format (per category; categories are chat, code, crazy):
//   v=1                                  format version (omitted means 1)
//   chat_b=eci:100                       benchmarks + weights, comma list
//                                        of id:weight (weight optional,
//                                        default 100; weights are
//                                        relative, need not sum to 100)
//   chat_min=50                          minimum score (0-100 floor)
//   chat_max=5                           max input price, USD per 1M tokens
//   chat_missing=exclude                 exclude | reweight | zero
//   chat_lock=openai/gpt-6-sol           optional: lock this exact model
// (same with code_ and crazy_ prefixes)
//
// Backwards-compatibility rule: a v=1 URL must keep working years later.
// Breaking format changes ship as v=2; v1 parsing below never changes
// meaning. Unknown versions fall back to v1 defaults (never an error).
//
// Robustness rule: parsing NEVER throws. A malformed value falls back to
// the default for that one setting; a fully malformed URL yields the
// defaults. The site answers every URL with 200 and a usable page.

export const BENCHMARKS = {
  eci: { name: "Epoch Capabilities Index (ECI)", source: "Epoch AI" },
  aaii: { name: "AA Intelligence Index", source: "Artificial Analysis" },
  aacoding: { name: "AA Coding Agent Index", source: "Artificial Analysis" },
  design: { name: "Design Arena Frontend", source: "Design Arena" },
};
export const BENCHMARK_IDS = Object.keys(BENCHMARKS);
export const CATEGORIES = ["chat", "code", "crazy"];
export const MISSING_MODES = ["exclude", "reweight", "zero"];

// Recommended defaults: ECI for every category (the broadest single
// capability signal), with floors/caps a typical team would accept.
// Price caps are input USD per 1M tokens.
export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  categories: Object.freeze({
    chat: Object.freeze({ benchmarks: { eci: 100 }, minScore: 50, maxPrice: 5, missing: "exclude" }),
    code: Object.freeze({ benchmarks: { eci: 100 }, minScore: 50, maxPrice: 15, missing: "exclude" }),
    crazy: Object.freeze({ benchmarks: { eci: 100 }, minScore: 75, maxPrice: 30, missing: "exclude" }),
  }),
  locked: Object.freeze({ chat: null, code: null, crazy: null }),
});

const cloneDefaults = () => JSON.parse(JSON.stringify(DEFAULT_SETTINGS));

function parseBenchmarks(raw, fallback) {
  if (typeof raw !== "string" || !raw.trim()) return { ...fallback };
  const out = {};
  for (const part of raw.split(",")) {
    const [idRaw, wRaw] = part.split(":");
    const id = (idRaw || "").trim().toLowerCase();
    if (!BENCHMARK_IDS.includes(id)) continue;
    const w = wRaw === undefined ? 100 : Number(wRaw);
    if (!Number.isFinite(w) || w <= 0) continue;
    out[id] = Math.min(w, 10000);
  }
  return Object.keys(out).length ? out : { ...fallback };
}

function parseNumber(raw, fallback, min, max) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

// Accepts a query string ("?chat_min=50" or "chat_min=50"), a full URL,
// or a URLSearchParams. Returns { settings, hasParams } where hasParams
// is true when the URL carried ANY recognized settings parameter (the
// bare landing page is exactly the no-params case).
export function parseSettings(input) {
  let params;
  try {
    if (input instanceof URLSearchParams) params = input;
    else if (typeof input === "string" && /^https?:\/\//i.test(input)) params = new URL(input).searchParams;
    else params = new URLSearchParams(typeof input === "string" ? input.replace(/^\?/, "") : "");
  } catch {
    return { settings: cloneDefaults(), hasParams: false };
  }
  const settings = cloneDefaults();
  let hasParams = false;
  const v = params.get("v");
  if (v !== null) {
    hasParams = true;
    const n = Number(v);
    settings.version = Number.isInteger(n) && n >= 1 ? n : 1; // unknown -> v1 semantics
  }
  for (const cat of CATEGORIES) {
    const d = DEFAULT_SETTINGS.categories[cat];
    const target = settings.categories[cat];
    if (params.has(`${cat}_b`)) { hasParams = true; target.benchmarks = parseBenchmarks(params.get(`${cat}_b`), d.benchmarks); }
    if (params.has(`${cat}_min`)) { hasParams = true; target.minScore = parseNumber(params.get(`${cat}_min`), d.minScore, 0, 100); }
    if (params.has(`${cat}_max`)) { hasParams = true; target.maxPrice = parseNumber(params.get(`${cat}_max`), d.maxPrice, 0, 100000); }
    if (params.has(`${cat}_missing`)) {
      hasParams = true;
      const m = (params.get(`${cat}_missing`) || "").trim().toLowerCase();
      target.missing = MISSING_MODES.includes(m) ? m : d.missing;
    }
    if (params.has(`${cat}_lock`)) {
      hasParams = true;
      const id = (params.get(`${cat}_lock`) || "").trim();
      settings.locked[cat] = /^[a-z0-9._~/-]+$/i.test(id) && id.length <= 200 ? id : null;
    }
  }
  return { settings, hasParams };
}

// Serialize settings back to a canonical query string (no leading "?").
// v is omitted for v1 (omitted means 1). Locked models, when present,
// replace that category's computed settings in effect (see calc.mjs) but
// the category settings are still emitted so unlocking is lossless.
export function buildQuery(settings) {
  const p = new URLSearchParams();
  if (settings.version && settings.version !== 1) p.set("v", String(settings.version));
  for (const cat of CATEGORIES) {
    const c = settings.categories[cat];
    const b = Object.entries(c.benchmarks).map(([id, w]) => `${id}:${w}`).join(",");
    p.set(`${cat}_b`, b);
    p.set(`${cat}_min`, String(c.minScore));
    p.set(`${cat}_max`, String(c.maxPrice));
    p.set(`${cat}_missing`, c.missing);
    if (settings.locked?.[cat]) p.set(`${cat}_lock`, settings.locked[cat]);
  }
  return p.toString();
}

export function settingsUrl(base, settings) {
  return `${base}?${buildQuery(settings)}`;
}

// Locked-models URL: same settings, with the three chosen model ids
// locked in. Locked URLs show exactly those models.
export function lockedUrl(base, settings, lockedIds) {
  const s = JSON.parse(JSON.stringify(settings));
  for (const cat of CATEGORIES) s.locked[cat] = lockedIds[cat] || null;
  return settingsUrl(base, s);
}
