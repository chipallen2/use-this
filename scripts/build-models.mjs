// scripts/build-models.mjs - builds data/models.json, the ONLY data
// product of the daily refresh in the shareable-URL architecture.
//
// The backend's job is just this: keep benchmark scores + prices fresh.
// It publishes RAW model data - per-benchmark scores normalized to
// 0-100 by the fixed method below, plus input/output USD per 1M tokens
// from the OpenRouter catalog. It computes NO picks; picks are computed
// from URL settings by src/calc.mjs, in the browser and in the bot
// renderer alike.
//
// Fixed normalization (not a user setting, never changes per-URL):
//   normalized = raw / (best raw in pool) * 100, rounded to 2dp.
// The top model of every benchmark scores exactly 100.
//
// Price rule (hard): price = input USD per 1M tokens from provider
// pricing (OpenRouter). A model with NO input price cannot be
// published. If any top-10 model (by any benchmark) lacks a price, or
// more than 25% of benchmarked models lack one, this script exits 1
// and publishes nothing - the failure is loud, never silent.
//
// Inputs: data/candidates.json (AA Intelligence + AA Coding + Design
// Arena pools from scripts/scrape.mjs), the OpenRouter catalog API,
// and Epoch AI's public ECI scores CSV.
// Usage: node scripts/build-models.mjs [datadir]

import { readFileSync, writeFileSync } from "fs";
import { findOpenRouterModel } from "./scrape.mjs";

const DATA = process.argv[2] || "data";
const ECI_URL = "https://epoch.ai/data/eci_scores.csv";
const OR_URL = "https://openrouter.ai/api/v1/models";

const round2 = (n) => Number(n.toFixed(2));

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length)
    .map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

export async function fetchEci() {
  const res = await fetch(ECI_URL);
  if (!res.ok) throw new Error(`ECI HTTP ${res.status}`);
  const rows = parseCsv(await res.text());
  return rows.map((r) => ({ model: r["Display name"] || r.Model, raw: Number(r.eci) }))
    .filter((r) => r.model && Number.isFinite(r.raw));
}

export async function fetchOpenRouter() {
  const res = await fetch(OR_URL);
  if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status}`);
  const json = await res.json();
  return json.data.map((m) => ({
    id: m.id, name: m.name,
    promptPerMillion: m.pricing?.prompt === undefined ? null : Number(m.pricing.prompt) * 1_000_000,
    completionPerMillion: m.pricing?.completion === undefined ? null : Number(m.pricing.completion) * 1_000_000,
  }));
}

// rawPools: { benchmarkId: [ { openRouterId|null, modelName, raw } ] }
export function assembleModels(rawPools, orModels) {
  const byId = new Map();
  const ensure = (id, name) => {
    if (!byId.has(id)) byId.set(id, { id, name, benchmarks: {} });
    return byId.get(id);
  };
  for (const [bench, rows] of Object.entries(rawPools)) {
    const max = Math.max(...rows.map((r) => r.raw).filter((n) => Number.isFinite(n) && n > 0), 0);
    for (const r of rows) {
      if (!r.openRouterId || r.openRouterId.startsWith("unmatched:") || !Number.isFinite(r.raw)) continue;
      const m = ensure(r.openRouterId, r.modelName);
      const norm = max > 0 ? round2((r.raw / max) * 100) : null;
      if (m.benchmarks[bench] === undefined || norm > m.benchmarks[bench]) m.benchmarks[bench] = norm;
    }
  }
  const orById = new Map(orModels.map((m) => [m.id, m]));
  const models = [], priceless = [];
  for (const m of byId.values()) {
    const or = orById.get(m.id);
    const input = or?.promptPerMillion;
    if (input === null || input === undefined || !Number.isFinite(input)) { priceless.push(m.id); continue; }
    models.push({
      id: m.id, name: (or.name || m.name).replace(/^[^:]{1,40}:\s+/, ""),
      inputPrice: round2(input), outputPrice: or.completionPerMillion == null ? null : round2(or.completionPerMillion),
      benchmarks: m.benchmarks,
    });
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return { models, priceless };
}

async function main() {
  const cands = JSON.parse(readFileSync(`${DATA}/candidates.json`, "utf8"));
  const orModels = await fetchOpenRouter();
  const pools = {
    aaii: (cands.agent || []).map((c) => ({ openRouterId: c.openRouterId, modelName: c.model, raw: c.score })),
    aacoding: (cands.everyday || []).map((c) => ({ openRouterId: c.openRouterId, modelName: c.model, raw: c.aaRaw })),
    design: (cands.everyday || []).map((c) => ({ openRouterId: c.openRouterId, modelName: c.model, raw: c.designElo })),
  };
  try {
    const eci = await fetchEci();
    pools.eci = [];
    for (const row of eci) {
      const res = findOpenRouterModel(row.model, orModels.map((m) => ({ ...m, supportedParameters: [], reasoning: {} })));
      pools.eci.push({ openRouterId: res.kind === "alias" ? res.model?.id : null, modelName: row.model, raw: row.raw });
    }
    console.log(`ECI: ${pools.eci.filter((r) => r.openRouterId).length}/${eci.length} matched to OpenRouter`);
  } catch (e) {
    console.warn(`ECI fetch failed (continuing without ECI): ${e.message}`);
  }
  const { models, priceless } = assembleModels(pools, orModels);
  // Hard-failure rule for missing input prices.
  const topIds = new Set();
  for (const rows of Object.values(pools)) {
    [...rows].filter((r) => r.openRouterId).sort((a, b) => b.raw - a.raw).slice(0, 10)
      .forEach((r) => topIds.add(r.openRouterId));
  }
  const topPriceless = priceless.filter((id) => topIds.has(id));
  if (!models.length) { console.error("BUILD-MODELS FAILED: 0 models with prices"); process.exit(1); }
  if (topPriceless.length) { console.error(`BUILD-MODELS FAILED: top-10 model(s) missing input price: ${topPriceless.join(", ")}`); process.exit(1); }
  if (priceless.length > models.length * 0.25) { console.error(`BUILD-MODELS FAILED: ${priceless.length} benchmarked models missing input price (>25%)`); process.exit(1); }
  if (priceless.length) console.warn(`priceless models excluded: ${priceless.join(", ")}`);
  const out = { generatedAt: new Date().toISOString(), models };
  writeFileSync(`${DATA}/models.json`, JSON.stringify(out, null, 2));
  console.log(`models.json: ${models.length} models`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) main();
