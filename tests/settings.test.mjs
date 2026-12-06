import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSettings, buildQuery, lockedUrl, DEFAULT_SETTINGS, defaultCategoryList, categoryListToSettings, settingsToCategoryList, isDefaultCategoryList } from "../src/settings.mjs";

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

test("v2: parses dynamic slots with names, in order", () => {
  const { settings, hasParams } = parseSettings("v=2&c1_name=Chatting&c1_b=eci:100&c1_min=50&c1_max=5&c1_missing=exclude&c2_name=Support%20Desk&c2_b=aaii:50,eci:50&c2_min=40&c2_max=3&c2_missing=reweight");
  assert.equal(hasParams, true);
  assert.equal(settings.version, 2);
  assert.deepEqual(settings.categoryOrder, ["c1", "c2"]);
  assert.equal(settings.categoryNames.c2, "Support Desk");
  assert.deepEqual(settings.categories.c2.benchmarks, { aaii: 50, eci: 50 });
  assert.equal(settings.categories.c2.minScore, 40);
  assert.equal(settings.categories.c2.maxPrice, 3);
  assert.equal(settings.categories.c2.missing, "reweight");
});

test("v2: round trip buildQuery(parse) preserves list, names and settings", () => {
  const list = defaultCategoryList();
  list[0].name = "Team Chat";
  list.push({ name: "Images", benchmarks: { design: 100 }, minScore: 20, maxPrice: 9, missing: "zero" });
  const s = categoryListToSettings(list);
  assert.equal(s.version, 2);
  const back = parseSettings(buildQuery(s)).settings;
  assert.deepEqual(settingsToCategoryList(back), list);
});

test("v2: untouched default list serializes as byte-identical v1", () => {
  const list = defaultCategoryList();
  assert.equal(isDefaultCategoryList(list), true);
  const s = categoryListToSettings(list);
  assert.equal(s.version, 1);
  assert.equal(buildQuery(s), buildQuery(parseSettings("").settings));
});

test("v2: renaming one default category switches the link to v2 and keeps the name", () => {
  const list = defaultCategoryList();
  list[1].name = "Shipping Code";
  const q = buildQuery(categoryListToSettings(list));
  assert.match(q, /^v=2&/);
  assert.match(q, /c2_name=Shipping\+Code/);
  const back = settingsToCategoryList(parseSettings(q).settings);
  assert.equal(back[1].name, "Shipping Code");
  assert.equal(back.length, 3);
});

test("v2: deleting down to one category round-trips", () => {
  const list = [defaultCategoryList()[0]];
  const s = categoryListToSettings(list);
  assert.equal(s.version, 2);
  assert.deepEqual(settingsToCategoryList(parseSettings(buildQuery(s)).settings), list);
});

test("v2: malformed slot values fall back per-setting, name defaults generated", () => {
  const { settings } = parseSettings("v=2&c1_min=abc&c1_missing=bogus&c1_b=nope:1");
  assert.equal(settings.version, 2);
  assert.equal(settings.categories.c1.minScore, 50);
  assert.equal(settings.categories.c1.missing, "exclude");
  assert.deepEqual(settings.categories.c1.benchmarks, { eci: 100 });
  assert.equal(settings.categoryNames.c1, "Category 1");
});

test("v2: v=2 with no slots falls back to usable defaults", () => {
  const { settings } = parseSettings("v=2");
  assert.equal(settings.categories.chat.minScore, DEFAULT_SETTINGS.categories.chat.minScore);
});

test("full URL input accepted", () => {
  const { settings } = parseSettings("https://justusethismodel.com/?chat_min=77");
  assert.equal(settings.categories.chat.minScore, 77);
});
