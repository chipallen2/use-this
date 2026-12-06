// src/calc.mjs - the shared pick calculation for Just Use This Model.
//
// ONE module, two runners: the browser imports it to compute picks from
// the URL settings, and the build-time renderer imports it to produce
// the crawler/bot HTML. Same inputs -> same picks, always.
//
// Data contract (data/models.json, produced by the daily refresh):
//   { generatedAt, models: [ { id, name, inputPrice, outputPrice,
//                              benchmarks: { eci: 0..100|null, ... } } ] }
// Benchmark scores arrive ALREADY normalized to 0-100 by the data
// pipeline's fixed method (raw score / best raw score in pool * 100;
// the top model of each benchmark is 100). Normalization is a property
// of the data, never a user setting. Every published model is
// guaranteed to have an input price (the refresh hard-fails otherwise).
//
// PICK RULE (exact): within a category, a model is eligible when its
// combined score is at or above the category's score floor (minScore)
// AND its input price is at or below the price cap (maxPrice, USD per
// 1M input tokens). Among eligible models the winner is the one with
// the HIGHEST combined score; ties break to the lower input price,
// then to the lexicographically smaller model id (deterministic).
// Combined score = weighted average of the chosen benchmarks, with
// missing benchmark data handled per the category's missing-data mode:
//   exclude  - a model missing ANY chosen benchmark is ineligible.
//   reweight - weights renormalize over the benchmarks the model has;
//              a model with none of them is ineligible.
//   zero     - a missing benchmark counts as 0 in the weighted average.
// A locked model (URL *_lock param) bypasses scoring entirely: the
// card shows exactly that model.

import { CATEGORIES } from "./settings.mjs";

export function combinedScore(model, catSettings) {
  const entries = Object.entries(catSettings.benchmarks);
  let num = 0, den = 0, missingCount = 0;
  for (const [id, weight] of entries) {
    const v = model.benchmarks?.[id];
    if (v === null || v === undefined || !Number.isFinite(v)) {
      missingCount++;
      if (catSettings.missing === "zero") { den += weight; }
      continue;
    }
    num += v * weight;
    den += weight;
  }
  if (catSettings.missing === "exclude" && missingCount > 0) return null;
  if (den === 0) return null;
  // A model with NONE of the chosen benchmarks has no score at all, in
  // every mode - "zero" zeroes missing benchmarks, it does not invent
  // a score for a model with no data.
  if (missingCount === entries.length) return null;
  return num / den;
}

export function scoreCategory(models, cat, catSettings, lockedId) {
  if (lockedId) {
    const m = models.find((x) => x.id === lockedId);
    if (m) return { category: cat, status: "locked", model: m, score: combinedScore(m, catSettings), ranked: [] };
    // Unknown locked id: fall through to normal computation rather than
    // showing a broken card.
  }
  const scored = [];
  let missingExcluded = 0, overCap = 0, underFloor = 0;
  for (const m of models) {
    const s = combinedScore(m, catSettings);
    if (s === null) { missingExcluded++; continue; }
    if (m.inputPrice > catSettings.maxPrice) { overCap++; continue; }
    if (s < catSettings.minScore) { underFloor++; continue; }
    scored.push({ model: m, score: s });
  }
  scored.sort((a, b) =>
    b.score - a.score ||
    a.model.inputPrice - b.model.inputPrice ||
    (a.model.id < b.model.id ? -1 : a.model.id > b.model.id ? 1 : 0));
  if (!scored.length) {
    const reasons = [];
    if (missingExcluded) reasons.push(`${missingExcluded} model(s) lacked a chosen benchmark`);
    if (overCap) reasons.push(`${overCap} model(s) cost more than $${catSettings.maxPrice}/1M input`);
    if (underFloor) reasons.push(`${underFloor} model(s) scored under ${catSettings.minScore}`);
    return {
      category: cat, status: "none", model: null, score: null, ranked: [],
      reason: `No model scores ${catSettings.minScore}+ under $${catSettings.maxPrice}`,
      detail: reasons.join("; ") || "No models in the data set",
    };
  }
  return { category: cat, status: "pick", model: scored[0].model, score: scored[0].score, ranked: scored };
}

export function computePicks(models, settings) {
  const out = {};
  // v1 settings iterate the three fixed slots; v2 settings carry their
  // own ordered slot list (categoryOrder). The per-category pick rule
  // (scoreCategory) is identical either way.
  const keys = Array.isArray(settings.categoryOrder) && settings.categoryOrder.length
    ? settings.categoryOrder
    : CATEGORIES;
  for (const cat of keys) {
    if (!settings.categories[cat]) continue;
    out[cat] = scoreCategory(models, cat, settings.categories[cat], settings.locked?.[cat] ?? null);
  }
  return out;
}
