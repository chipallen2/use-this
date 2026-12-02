import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSettings, buildQuery, lockedUrl, DEFAULT_SETTINGS } from "../src/settings.mjs";

test("no params -> defaults, hasParams false (landing case)", () => {
  const { settings, hasParams } = parseSettings("");
  assert.equal(hasParams, false);
  assert.deepEqual(settings, JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
});

test("v omitted means v1; explicit v=1 same", () => {
  assert.equal(parseSettings("chat_min=10").settings.version, 1);
  assert.equal(parseSettings("v=1&chat_min=10").settings.version, 1);
});

test("unknown future version does not crash; falls back to v1 semantics", () => {
  const { settings } = parseSettings("v=99&chat_min=10");
  assert.equal(settings.categories.chat.minScore, 10);
});

test("parses per-category benchmarks, weights, floor, cap, missing mode", () => {
  const { settings, hasParams } = parseSettings("chat_b=eci:60,aaii:40&chat_min=55&chat_max=3.5&chat_missing=reweight&code_b=aacoding&crazy_lock=openai/gpt-6-sol");
  assert.equal(hasParams, true);
  assert.deepEqual(settings.categories.chat.benchmarks, { eci: 60, aaii: 40 });
  assert.equal(settings.categories.chat.minScore, 55);
  assert.equal(settings.categories.chat.maxPrice, 3.5);
  assert.equal(settings.categories.chat.missing, "reweight");
  assert.deepEqual(settings.categories.code.benchmarks, { aacoding: 100 });
  assert.equal(settings.locked.crazy, "openai/gpt-6-sol");
});

test("malformed values fall back per-setting, never throw", () => {
  const { settings } = parseSettings("chat_min=abc&chat_max=-5&chat_missing=bogus&chat_b=nope:3,eci:xyz&v=banana");
  const d = DEFAULT_SETTINGS.categories.chat;
  assert.equal(settings.categories.chat.minScore, d.minScore);
  assert.equal(settings.categories.chat.maxPrice, 0); // -5 clamps to 0, still a number
  assert.equal(settings.categories.chat.missing, "exclude");
  assert.deepEqual(settings.categories.chat.benchmarks, d.benchmarks);
  assert.equal(settings.version, 1);
});

test("garbage input yields defaults", () => {
  for (const bad of ["%%%", "http://", null, undefined, 42, "chat_lock=has space!"]) {
    const { settings } = parseSettings(bad);
    assert.equal(settings.categories.chat.minScore, DEFAULT_SETTINGS.categories.chat.minScore);
    assert.equal(settings.locked.chat, null);
  }
});

test("round trip: buildQuery(parse) preserves settings", () => {
  const q = "chat_b=eci:60,aaii:40&chat_min=55&chat_max=3.5&chat_missing=zero&code_lock=anthropic/claude-opus-5.5";
  const a = parseSettings(q).settings;
  const b = parseSettings(buildQuery(a)).settings;
  assert.deepEqual(b, a);
});

test("lockedUrl locks all three categories", () => {
  const url = lockedUrl("https://justusethismodel.com/", parseSettings("").settings, { chat: "a/x", code: "b/y", crazy: "c/z" });
  const { settings } = parseSettings(url);
  assert.deepEqual(settings.locked, { chat: "a/x", code: "b/y", crazy: "c/z" });
});

test("full URL input accepted", () => {
  const { settings } = parseSettings("https://justusethismodel.com/?chat_min=77");
  assert.equal(settings.categories.chat.minScore, 77);
});
