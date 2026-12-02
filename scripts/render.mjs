// scripts/render.mjs - builds the static site for Just Use This Model.
//
// Outputs (dist/):
//   index.html  - the app. With no query params it shows the landing
//                 page (explanation + settings form pre-filled with the
//                 recommended defaults). With settings params it
//                 computes picks IN THE BROWSER from the embedded model
//                 data, using src/settings.mjs + src/calc.mjs inlined
//                 verbatim - the exact modules this renderer imports.
//   bot.html    - the crawler view: this same page, server-rendered
//                 (build-time) with the recommended default settings,
//                 computed by importing the same src/calc.mjs. Served
//                 to bot user-agents by the rewrite in vercel.json.
//                 There is no JSON bot API, by design.
//   docs.html   - the settings/URL documentation page.
//   models.json - the raw model data (benchmarks + prices), for agents.
//
// Malformed URLs never 404 and never error: the client parser falls
// back to defaults (see src/settings.mjs).
// Usage: node scripts/render.mjs [datadir] [outdir]

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, readdirSync } from "fs";
import { parseSettings, buildQuery, DEFAULT_SETTINGS, BENCHMARKS, CATEGORIES } from "../src/settings.mjs";
import { computePicks } from "../src/calc.mjs";

const DATA = process.argv[2] || "data";
const OUTDIR = process.argv[3] || "dist";
mkdirSync(OUTDIR, { recursive: true });

const data = JSON.parse(readFileSync(`${DATA}/models.json`, "utf8"));
const models = data.models;
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Inline the shared modules into the page: strip ESM import/export
// syntax so the identical source runs as a classic script.
function inlineModule(path) {
  return readFileSync(path, "utf8")
    .replace(/^import[\s\S]*?from\s+"[^"]+";$/gm, "")
    .replace(/^export\s+(?=(const|function|let|var)\s)/gm, "")
    .replace(/^export\s*\{[^}]*\};?$/gm, "");
}
const sharedJs = inlineModule(new URL("../src/settings.mjs", import.meta.url).pathname)
  + "\n" + inlineModule(new URL("../src/calc.mjs", import.meta.url).pathname);

const CSS = `
*{box-sizing:border-box}html{min-height:100%}
body{margin:0;min-height:100svh;padding:clamp(20px,3vw,52px);display:flex;flex-direction:column;background:#2345ff;color:#fff;font-family:Arial,Helvetica,sans-serif;-webkit-font-smoothing:antialiased}
header{margin-bottom:clamp(28px,4vh,48px)}h1{margin:0;font-size:clamp(26px,6vw,96px);font-weight:900;line-height:.96;letter-spacing:-.05em}
header p{margin:18px 0 0;font-size:clamp(18px,1.7vw,26px);line-height:1.35;max-width:60em}
.topbar{display:flex;gap:10px;flex-wrap:wrap;margin-top:22px}
button{padding:10px 18px;border:2px solid currentColor;border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:14px;font-weight:700;cursor:pointer}
button.primary{background:#fff;color:#2345ff;border-color:#fff}
main{flex:1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(14px,1.5vw,24px)}
@media(max-width:820px){main{grid-template-columns:1fr}}
article{min-height:340px;padding:clamp(24px,2.6vw,44px);border-radius:24px;display:flex;flex-direction:column;color:#141414;cursor:pointer}
.chat{background:#c5ff32}.code{background:#ff795e}.crazy{background:#7926ec;color:#fff}
article h2{margin:0;font-size:clamp(29px,3vw,48px);font-weight:800;line-height:1.03;letter-spacing:-.045em}
article .model{margin:auto 0 0;padding-top:48px;font-size:clamp(34px,4vw,64px);font-weight:900;line-height:.97;letter-spacing:-.05em}
article .meta{margin:20px 0 0;font-size:15px;line-height:1.6}
article .tap{margin:14px 0 0;font-size:13px;font-weight:900;letter-spacing:.07em;text-transform:uppercase;opacity:.85}
.landing{background:#fff;color:#141414;border-radius:24px;padding:clamp(24px,3vw,48px);grid-column:1/-1}
fieldset{border:2px solid #141414;border-radius:16px;margin:0 0 18px;padding:16px}
legend{font-weight:900;padding:0 8px}label{display:block;font-size:14px;font-weight:700;margin:10px 0 4px}
input,select{font:inherit;padding:8px 10px;border:2px solid #141414;border-radius:10px;width:100%;max-width:340px;background:#fff}
.benchrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.benchrow input{max-width:90px}
.modal{display:none;position:fixed;inset:0;background:rgba(10,10,40,.72);z-index:50;overflow-y:auto;padding:clamp(12px,3vw,40px)}
.modal.open{display:block}.modal-card{max-width:920px;margin:0 auto;border-radius:24px;padding:clamp(24px,3vw,44px);background:#fff;color:#141414;position:relative}
.close{position:absolute;top:14px;right:16px;border:2px solid currentColor;background:transparent;font-size:26px;font-weight:900;width:44px;height:44px;border-radius:50%;line-height:1;padding:0}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left}
footer{padding-top:20px;text-align:center;font-size:12px;line-height:1.5}footer a{color:inherit}
`;

const CAT_META = {
  chat: { title: "Chatting", expl: "Best for everyday chats" },
  code: { title: "Everyday Coding", expl: "Best for normal coding" },
  crazy: { title: "Crazy Hard Coding", expl: "Best money-no-object pick for really hard tasks" },
};

function cardHtml(cat, result) {
  const meta = CAT_META[cat];
  if (!result || result.status === "none") {
    return `<article class="${cat}"><h2>${meta.title}</h2><p>${meta.expl}</p><div class="model">No Model Fits</div><p class="meta">${esc(result?.reason || "No model fits these settings")}${result?.detail ? `<br>${esc(result.detail)}` : ""}</p></article>`;
  }
  const m = result.model;
  return `<article class="${cat}" data-cat="${cat}"><h2>${meta.title}</h2><p>${meta.expl}</p><div class="model">${esc(m.name)}</div><p class="meta">${result.status === "locked" ? "Locked by this link<br>" : ""}Score ${result.score == null ? "n/a" : result.score.toFixed(1)}<br>Input $${m.inputPrice}/1M tokens<br><span style="opacity:.75">OpenRouter: ${esc(m.id)}</span></p><p class="tap">Tap for full ranking</p></article>`;
}

function pageShell({ title, body }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#2345ff">
<meta name="description" content="Just Use This Model - a shareable link that tells your team which AI model to use for chatting, coding, and hard coding, computed from live benchmarks and your settings in the URL.">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
${body}
<footer>Just Use This Model - open source. Benchmarks: Epoch AI (ECI), Artificial Analysis, Design Arena. Prices: input USD per 1M tokens. <a href="/docs.html">Settings docs</a></footer>
</body>
</html>`;
}

// ---- bot.html: server-rendered default picks (same calc module) ----
{
  const picks = computePicks(models, DEFAULT_SETTINGS);
  const cards = CATEGORIES.map((cat) => cardHtml(cat, picks[cat])).join("\n");
  const body = `<header><h1>JUST USE THIS MODEL</h1><p>Today's best model for chatting, coding, and hard coding - computed from live benchmarks with the recommended default settings (Epoch Capabilities Index, all categories).</p></header><main>${cards}</main>`;
  writeFileSync(`${OUTDIR}/bot.html`, pageShell({ title: "Just Use This Model - Today's Best Model", body }));
}

// ---- docs.html ----
{
  const example = `https://justusethismodel.com/?${buildQuery(DEFAULT_SETTINGS)}`;
  const benchRows = Object.entries(BENCHMARKS).map(([id, b]) => `<tr><td><code>${id}</code></td><td>${esc(b.name)}</td><td>${esc(b.source)}</td></tr>`).join("");
  const body = `<header><h1>SETTINGS DOCS</h1><p>Every setting for Just Use This Model lives in the URL. There is no account, no database, and no server state - a link fully describes the picks it shows.</p></header>
<main><div class="landing">
<h2>Example URL</h2><p><code style="word-break:break-all">${esc(example)}</code></p>
<h2>Parameters</h2>
<p>There are three categories: <code>chat</code>, <code>code</code>, and <code>crazy</code>. Each takes the same settings, prefixed by the category (shown here for chat):</p>
<table><tr><th>Param</th><th>Meaning</th><th>Format</th></tr>
<tr><td><code>v</code></td><td>Settings format version. Omitted means 1. A v=1 URL keeps working forever; breaking changes ship as v=2.</td><td><code>v=1</code></td></tr>
<tr><td><code>chat_b</code></td><td>Benchmarks and their relative weights for this category.</td><td>Comma list of <code>id:weight</code>, e.g. <code>eci:100</code> or <code>eci:60,aaii:40</code>. Weights are relative and need not sum to 100.</td></tr>
<tr><td><code>chat_min</code></td><td>Score floor: only models scoring at or above this (0-100) can win.</td><td>Number, e.g. <code>chat_min=50</code></td></tr>
<tr><td><code>chat_max</code></td><td>Price cap on the input price.</td><td>USD per 1M input tokens, e.g. <code>chat_max=5</code></td></tr>
<tr><td><code>chat_missing</code></td><td>How models missing a chosen benchmark are treated (see below).</td><td><code>exclude</code> | <code>reweight</code> | <code>zero</code></td></tr>
<tr><td><code>chat_lock</code></td><td>Lock one exact model for this category. Locked links show exactly the locked models, no scoring.</td><td>Model id, e.g. <code>chat_lock=openai/gpt-6-sol</code></td></tr></table>
<h2>Benchmarks</h2><table><tr><th>Id</th><th>Benchmark</th><th>Source</th></tr>${benchRows}</table>
<p>Scores are normalized to 0-100 by the data pipeline's fixed method (raw score divided by the best raw score in the pool, times 100). Normalization is never a user setting.</p>
<h2>Price means input price</h2>
<p>All prices are the model's <b>input price in USD per 1M tokens</b>, from provider pricing. Your real cost also depends on output tokens (each model also has an output price per 1M, shown in the detail/ranking view) and on how many tokens each task actually uses. The main cards and the price cap use the input price only.</p>
<h2>Pick rule</h2>
<p>Among models at or above the score floor and at or under the price cap, the winner is the highest combined (weighted) score. Ties break to the lower input price, then to the model id. If nothing fits, the card says "No Model Fits" and explains why.</p>
<h2>Missing-data modes</h2>
<table><tr><th>Mode</th><th>Behavior</th></tr>
<tr><td><code>exclude</code> (default)</td><td>A model missing any chosen benchmark is ineligible.</td></tr>
<tr><td><code>reweight</code></td><td>Weights renormalize over the benchmarks the model actually has.</td></tr>
<tr><td><code>zero</code></td><td>A missing benchmark counts as 0 in the weighted average.</td></tr></table>
<h2>Bots and bad URLs</h2>
<p>Crawlers receive the same page, server-rendered with the recommended default settings - the same calculation module runs in both places, so bots and people see the same picks. There is no separate JSON API. A malformed URL never 404s: bad parameters are ignored, defaults fill in, and the page loads with 200.</p>
<h2>Versioning</h2>
<p>The <code>v</code> parameter versions the format. v=1 is frozen: links shared today must render with the same picks logic years from now. Any future breaking change ships as v=2 alongside v=1, never instead of it.</p>
</div></main>`;
  writeFileSync(`${OUTDIR}/docs.html`, pageShell({ title: "Just Use This Model - Settings Docs", body }));
}

// ---- index.html: landing + client app ----
{
  const body = `<header><h1>JUST USE THIS MODEL</h1><p id="tagline">We crunch every major benchmark so you don't have to. Pick your settings once, share the link, and your whole team always knows which model to use.</p>
<div class="topbar" id="picksbar" style="display:none">
<button id="customizeBtn">Customize</button>
<button id="shareBtn">Share</button>
<button id="shareLockedBtn">Share Locked Models</button>
<a href="/docs.html"><button type="button">Docs</button></a>
</div></header>
<main id="main"></main>
<div class="modal" id="modal"><div class="modal-card"><button class="close" id="modalClose" aria-label="Close">&times;</button><div id="modalBody"></div></div></div>
<script>
const MODELS = ${JSON.stringify(models)};
const GENERATED_AT = ${JSON.stringify(data.generatedAt)};
${sharedJs}

const main = document.getElementById("main");
const modal = document.getElementById("modal");
const modalBody = document.getElementById("modalBody");
function openModal(html){ modalBody.innerHTML = html; modal.classList.add("open"); }
document.getElementById("modalClose").onclick = () => modal.classList.remove("open");
modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.remove("open"); });

const CAT_META = ${JSON.stringify(CAT_META)};
function escHtml(s){ return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
function cardHtml(cat, result){
  const meta = CAT_META[cat];
  if(!result || result.status === "none"){
    return '<article class="'+cat+'"><h2>'+meta.title+'</h2><p>'+meta.expl+'</p><div class="model">No Model Fits</div><p class="meta">'+escHtml(result ? result.reason : "No model fits")+(result && result.detail ? '<br>'+escHtml(result.detail) : '')+'</p></article>';
  }
  const m = result.model;
  return '<article class="'+cat+'" data-cat="'+cat+'"><h2>'+meta.title+'</h2><p>'+meta.expl+'</p><div class="model">'+escHtml(m.name)+'</div><p class="meta">'+(result.status==="locked" ? "Locked by this link<br>" : "")+'Score '+(result.score == null ? "n/a" : result.score.toFixed(1))+'<br>Input $'+m.inputPrice+'/1M tokens<br><span style="opacity:.75">OpenRouter: '+escHtml(m.id)+'</span></p><p class="tap">Tap for full ranking</p></article>';
}

function renderPicks(settings){
  document.getElementById("picksbar").style.display = "flex";
  const picks = computePicks(MODELS, settings);
  main.innerHTML = CATEGORIES.map((cat) => cardHtml(cat, picks[cat])).join("");
  main.querySelectorAll("article[data-cat]").forEach((el) => {
    el.onclick = () => showRanking(el.dataset.cat, picks[el.dataset.cat]);
  });
}
function showRanking(cat, result){
  if(!result || !result.ranked || !result.ranked.length){ openModal("<h2>"+CAT_META[cat].title+"</h2><p>No ranking available.</p>"); return; }
  const rows = result.ranked.map((r, i) => "<tr><td>"+(i+1)+"</td><td>"+escHtml(r.model.name)+"<br><span style='opacity:.7'>"+escHtml(r.model.id)+"</span></td><td>"+r.score.toFixed(1)+"</td><td>$"+r.model.inputPrice+"</td><td>"+(r.model.outputPrice == null ? "n/a" : "$"+r.model.outputPrice)+"</td></tr>").join("");
  openModal("<h2>"+CAT_META[cat].title+" - full ranking</h2><p>Score is the weighted benchmark average for this link's settings. Prices are USD per 1M tokens; real cost also depends on output tokens and task size.</p><table><tr><th>#</th><th>Model</th><th>Score</th><th>Input $/1M</th><th>Output $/1M</th></tr>"+rows+"</table>");
}

function settingsFormHtml(settings, idPrefix){
  return CATEGORIES.map((cat) => {
    const c = settings.categories[cat];
    const benchInputs = BENCHMARK_IDS.map((id) => '<label style="display:inline-block;margin-right:10px">'+id+' <input type="number" min="0" step="any" data-f="'+idPrefix+'_'+cat+'_w_'+id+'" value="'+(c.benchmarks[id] ?? "")+'" placeholder="off" style="max-width:90px"></label>').join("");
    return '<fieldset><legend>'+CAT_META[cat].title+'</legend>'
      + '<label>Benchmark weights (blank = not used)</label><div class="benchrow">'+benchInputs+'</div>'
      + '<label>Minimum score (0-100)</label><input type="number" min="0" max="100" step="any" data-f="'+idPrefix+'_'+cat+'_min" value="'+c.minScore+'">'
      + '<label>Max input price ($ per 1M tokens)</label><input type="number" min="0" step="any" data-f="'+idPrefix+'_'+cat+'_max" value="'+c.maxPrice+'">'
      + '<label>Missing benchmark data</label><select data-f="'+idPrefix+'_'+cat+'_missing">'
      + MISSING_MODES.map((m) => '<option value="'+m+'"'+(c.missing===m?" selected":"")+'>'+m+'</option>').join("")
      + '</select></fieldset>';
  }).join("");
}
function readForm(settings, idPrefix){
  const s = JSON.parse(JSON.stringify(settings));
  for(const cat of CATEGORIES){
    const b = {};
    for(const id of BENCHMARK_IDS){
      const el = document.querySelector('[data-f="'+idPrefix+'_'+cat+'_w_'+id+'"]');
      const v = el && el.value !== "" ? Number(el.value) : NaN;
      if(Number.isFinite(v) && v > 0) b[id] = v;
    }
    if(Object.keys(b).length) s.categories[cat].benchmarks = b;
    const min = document.querySelector('[data-f="'+idPrefix+'_'+cat+'_min"]');
    const max = document.querySelector('[data-f="'+idPrefix+'_'+cat+'_max"]');
    const mis = document.querySelector('[data-f="'+idPrefix+'_'+cat+'_missing"]');
    if(min && Number.isFinite(Number(min.value)) && min.value !== "") s.categories[cat].minScore = Number(min.value);
    if(max && Number.isFinite(Number(max.value)) && max.value !== "") s.categories[cat].maxPrice = Number(max.value);
    if(mis) s.categories[cat].missing = mis.value;
  }
  return s;
}

function renderLanding(){
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  main.innerHTML = '<div class="landing"><h2 style="margin-top:0">One link. The right model. For your whole team.</h2>'
    + '<p>Just Use This Model recomputes the best AI model for chatting, everyday coding, and crazy-hard coding from live benchmarks (Epoch AI ECI, Artificial Analysis, Design Arena) and provider prices. A manager picks the settings once - the benchmarks, a quality floor, a price cap - and shares the link. Everyone who opens it sees the same picks, because the settings live in the URL itself. No accounts, no database, nothing to install.</p>'
    + '<p>The form below is pre-filled with the recommended defaults (ECI for all three categories). Hit Generate and you get your shareable picks page.</p>'
    + settingsFormHtml(s, "land")
    + '<button class="primary" id="generateBtn" style="color:#2345ff;border-color:#141414;background:#c5ff32">Generate My Link</button>'
    + ' <a href="/docs.html">Read the settings docs</a></div>';
  document.getElementById("generateBtn").onclick = () => {
    const next = readForm(s, "land");
    location.href = location.pathname + "?" + buildQuery(next);
  };
}

const parsed = parseSettings(location.search);
if(parsed.hasParams){ renderPicks(parsed.settings); } else { renderLanding(); }

document.getElementById("customizeBtn").onclick = () => {
  const cur = parseSettings(location.search).settings;
  openModal("<h2>Customize</h2><p>Apply reloads this page with your new settings in the URL - that URL is the shareable link. <a href='/docs.html'>Settings docs</a></p>" + settingsFormHtml(cur, "cust") + '<button class="primary" id="applyBtn" style="color:#2345ff;border:2px solid #141414">Apply</button>');
  document.getElementById("applyBtn").onclick = () => {
    const next = readForm(cur, "cust");
    next.locked = cur.locked;
    location.href = location.pathname + "?" + buildQuery(next);
  };
};
document.getElementById("shareBtn").onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); document.getElementById("shareBtn").textContent = "Copied!"; }
  catch { openModal("<h2>Share this link</h2><p style='word-break:break-all'>"+escHtml(location.href)+"</p>"); }
};
document.getElementById("shareLockedBtn").onclick = () => {
  const cur = parseSettings(location.search).settings;
  const picks = computePicks(MODELS, cur);
  const opts = (sel) => MODELS.map((m) => '<option value="'+escHtml(m.id)+'"'+(m.id===sel?" selected":"")+'>'+escHtml(m.name)+'</option>').join("");
  openModal("<h2>Share Locked Models</h2><p>Pick the exact 3 models this link will show. They are locked into the URL - anyone opening it sees exactly these, no scoring.</p>"
    + CATEGORIES.map((cat) => '<label>'+CAT_META[cat].title+'</label><select id="lock_'+cat+'">'+opts(cur.locked[cat] || (picks[cat].model ? picks[cat].model.id : ""))+'</select>').join("<br>")
    + '<br><button class="primary" id="copyLockBtn" style="color:#2345ff;border:2px solid #141414">Copy Locked Link</button>');
  document.getElementById("copyLockBtn").onclick = async () => {
    const ids = {}; for(const cat of CATEGORIES) ids[cat] = document.getElementById("lock_"+cat).value;
    const url = lockedUrl(location.origin + location.pathname, cur, ids);
    try { await navigator.clipboard.writeText(url); document.getElementById("copyLockBtn").textContent = "Copied!"; }
    catch { openModal("<h2>Locked link</h2><p style='word-break:break-all'>"+escHtml(url)+"</p>"); }
  };
};
</script>`;
  writeFileSync(`${OUTDIR}/index.html`, pageShell({ title: "Just Use This Model - Today's Best Model", body }));
}

// ---- llms.txt: agent-facing summary with default picks ----
{
  const picks = computePicks(models, DEFAULT_SETTINGS);
  const line = (cat) => {
    const r = picks[cat];
    return r.model ? `- [${CAT_META[cat].title}: ${r.model.name}](https://justusethismodel.com/) - score ${r.score?.toFixed(1)}, input $${r.model.inputPrice}/1M, OpenRouter ID: \`${r.model.id}\`` : `- ${CAT_META[cat].title}: No Model Fits`;
  };
  writeFileSync(`${OUTDIR}/llms.txt`, `# JUST USE THIS MODEL

> Default-settings picks (Epoch Capabilities Index for all categories), recomputed daily from live benchmarks. Picks depend on URL settings - see https://justusethismodel.com/docs.html for the full settings format.

## Picks

${CATEGORIES.map(line).join("\n")}

## How it works

All settings live in the URL (benchmarks + weights, score floor, input-price cap, missing-data mode, optional locked models). No database, no accounts. Raw data: https://justusethismodel.com/models.json
`);
}

writeFileSync(`${OUTDIR}/models.json`, JSON.stringify(data, null, 2));
if (existsSync("assets")) for (const f of readdirSync("assets")) copyFileSync(`assets/${f}`, `${OUTDIR}/${f}`);
console.log(`rendered dist: index.html (landing+app), bot.html (default picks, ${models.length} models), docs.html, models.json`);
