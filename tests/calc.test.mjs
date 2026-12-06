import { test } from "node:test";
import assert from "node:assert/strict";
import { combinedScore, scoreCategory, computePicks } from "../src/calc.mjs";
import { parseSettings } from "../src/settings.mjs";

const MODELS = [
  { id: "a/top", name: "Top", inputPrice: 20, outputPrice: 60, benchmarks: { eci: 100, aaii: 90 } },
  { id: "b/mid", name: "Mid", inputPrice: 4, outputPrice: 12, benchmarks: { eci: 80 } },
  { id: "c/cheap", name: "Cheap", inputPrice: 1, outputPrice: 3, benchmarks: { eci: 60, aaii: 70 } },
  { id: "d/nodata", name: "NoData", inputPrice: 0.5, outputPrice: 1, benchmarks: {} },
];
const cat = (over = {}) => ({ benchmarks: { eci: 100 }, minScore: 50, maxPrice: 10, missing: "exclude", ...over });

test("pick rule: highest score at/above floor under cap wins", () => {
  const r = scoreCategory(MODELS, "chat", cat());
  assert.equal(r.status, "pick");
  assert.equal(r.model.id, "b/mid"); // top is over the $10 cap
});

test("floor excludes: raising min above all scores -> none with explanation", () => {
  const r = scoreCategory(MODELS, "chat", cat({ minScore: 95, maxPrice: 100 }));
  assert.equal(r.status, "pick"); // top scores 100 and is under $100 cap
  const r2 = scoreCategory(MODELS, "chat", cat({ minScore: 95, maxPrice: 10 }));
  assert.equal(r2.status, "none");
  assert.match(r2.reason, /No model scores 95\+ under \$10/);
});

test("cap excludes expensive models", () => {
  const r = scoreCategory(MODELS, "chat", cat({ maxPrice: 2 }));
  assert.equal(r.model.id, "c/cheap");
});

test("missing=exclude: model missing a chosen benchmark is ineligible", () => {
  const s = combinedScore(MODELS[1], { benchmarks: { eci: 50, aaii: 50 }, missing: "exclude", minScore: 0, maxPrice: 9 });
  assert.equal(s, null);
});

test("missing=reweight: weights renormalize over present benchmarks", () => {
  const s = combinedScore(MODELS[1], { benchmarks: { eci: 50, aaii: 50 }, missing: "reweight", minScore: 0, maxPrice: 9 });
  assert.equal(s, 80);
});

test("missing=zero: missing benchmark counts as 0", () => {
  const s = combinedScore(MODELS[1], { benchmarks: { eci: 50, aaii: 50 }, missing: "zero", minScore: 0, maxPrice: 9 });
  assert.equal(s, 40);
});

test("model with no benchmarks at all is ineligible in every mode", () => {
  for (const missing of ["exclude", "reweight", "zero"]) {
    assert.equal(combinedScore(MODELS[3], { benchmarks: { eci: 100 }, missing, minScore: 0, maxPrice: 9 }), null);
  }
});

test("locked model bypasses floor and cap and shows exactly that model", () => {
  const r = scoreCategory(MODELS, "chat", cat({ minScore: 99, maxPrice: 0.1 }), "a/top");
  assert.equal(r.status, "locked");
  assert.equal(r.model.id, "a/top");
});

test("unknown locked id falls back to normal computation", () => {
  const r = scoreCategory(MODELS, "chat", cat(), "zzz/nope");
  assert.equal(r.status, "pick");
});

test("tie-break: equal scores -> lower input price wins", () => {
  const ms = [
    { id: "x/pricey", name: "P", inputPrice: 9, outputPrice: 9, benchmarks: { eci: 80 } },
    { id: "y/cheap", name: "C", inputPrice: 2, outputPrice: 2, benchmarks: { eci: 80 } },
  ];
  assert.equal(scoreCategory(ms, "chat", cat()).model.id, "y/cheap");
});

test("computePicks covers all three categories from parsed URL settings", () => {
  const { settings } = parseSettings("chat_max=2&code_max=100&crazy_lock=a/top");
  const picks = computePicks(MODELS, settings);
  assert.equal(picks.chat.model.id, "c/cheap");
  assert.equal(picks.crazy.status, "locked");
  assert.ok(["pick", "none", "locked"].includes(picks.code.status));
});

test("computePicks follows a v2 categoryOrder with the same pick rule", () => {
  const { settings } = parseSettings("v=2&c1_name=Cheap&c1_b=eci:100&c1_min=50&c1_max=2&c1_missing=exclude&c2_name=Best&c2_b=eci:100&c2_min=50&c2_max=100&c2_missing=exclude");
  const picks = computePicks(MODELS, settings);
  assert.deepEqual(Object.keys(picks), ["c1", "c2"]);
  assert.equal(picks.c1.model.id, "c/cheap");
  assert.equal(picks.c2.model.id, "a/top");
});

test("no cost-per-task anywhere in results", () => {
  const r = scoreCategory(MODELS, "chat", cat());
  assert.equal(JSON.stringify(r).includes("costPerTask"), false);
});
