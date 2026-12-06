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
/* ---- Landing / setup (redesign): scoped under .home, an overlay that
   covers the picks chrome entirely. Picks page styles above unchanged. */
.home{position:fixed;inset:0;overflow-y:auto;background:#FBFBF8;color:#141414;z-index:20}
.home .wrap{max-width:880px;margin:0 auto;padding:0 20px 64px}
@media(min-width:821px){.home .wrap{padding:0 40px 80px}}
@media(max-width:820px){.home .wrap{padding-bottom:120px}}
.home .top{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:18px 0 8px}
.home .wordmark{font-size:19px;font-weight:900;letter-spacing:-.02em;border-bottom:4px solid #2345ff;padding-bottom:2px}
@media(max-width:820px){.home .wordmark{font-size:16px;white-space:nowrap}.home .top a{font-size:14px}}
.home a{color:#2345ff}
.home .top a{font-weight:700;text-decoration:none;font-size:15px}
.home h1{font-size:40px;line-height:1.05;letter-spacing:-.02em;font-weight:800;margin:28px 0 14px;color:#141414}
@media(max-width:820px){.home h1{font-size:30px}}
.home .sub{font-size:18px;line-height:1.5;max-width:34em;margin:0 0 22px}
.home button{font:inherit}
.home .btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:14px 22px;border-radius:999px;font-size:16px;font-weight:700;border:2px solid #141414;background:#fff;color:#141414;cursor:pointer}
.home .btn.primary{background:#2345ff;border-color:#2345ff;color:#fff}
.home .btn.small{min-height:44px;padding:10px 16px;font-size:14px}
.home .btn:disabled{opacity:.45;cursor:not-allowed}
.home .btn:focus-visible,.home a:focus-visible,.home input:focus-visible,.home select:focus-visible{outline:3px solid #2345ff;outline-offset:2px}
.home .quiet{display:inline-block;margin-top:14px;font-size:15px}
.home section{margin-top:56px}
@media(max-width:820px){.home section{margin-top:40px}}
.home .eyebrow{font-size:12px;font-weight:900;letter-spacing:.14em;color:#2345ff;text-transform:uppercase;margin:0 0 6px}
.home h2.sec{font-size:24px;margin:0 0 10px;letter-spacing:-.01em;color:#141414}
.home h3.strip{font-size:19px;margin:0 0 12px;color:#141414}
.home .proof-row{background:#fff;border:1.5px solid #141414;border-radius:12px;padding:12px 16px;margin:0 0 10px;font-size:15px;color:#141414}
.home .proof-line{display:flex;gap:8px 12px;flex-wrap:wrap;align-items:baseline}
.home .proof-sub{display:flex;gap:8px 12px;flex-wrap:wrap;align-items:baseline;margin-top:2px}
.home .proof-row b{font-size:16px}
.home .steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media(max-width:820px){.home .steps{grid-template-columns:1fr}}
.home .step{border-top:3px solid #141414;padding-top:10px}
.home .step .n{font-weight:900;color:#2345ff}
.home .step p{margin:4px 0 0;line-height:1.45}
.home .cat-card{background:#fff;border:1.5px solid #141414;border-radius:16px;padding:20px;margin:0 0 12px;color:#141414}
.home .cat-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap}
.home .cat-name{font-size:20px;font-weight:800;margin:0;line-height:1.2}
.home .cat-actions{display:flex;gap:8px;flex-wrap:wrap}
.home .cat-summary{margin:8px 0 0;line-height:1.45;color:#333}
.home .cat-pick{margin:6px 0 0;font-weight:700}
.home .editor{background:#F4F4EF;border-top:1.5px solid #141414;margin:16px -20px -20px;padding:18px 20px 20px;border-radius:0 0 16px 16px}
.home .editor label{display:block;font-size:15px;font-weight:700;margin:18px 0 6px;color:#141414}
.home .editor label:first-child{margin-top:0}
.home .help{font-size:13px;color:#444;margin:6px 0 0;line-height:1.45}
.home .err{color:#b00020;font-size:14px;margin:6px 0 0}
.home input[type=text],.home input[type=number],.home select{width:100%;max-width:420px;padding:12px;border:2px solid #141414;border-radius:10px;font:inherit;background:#fff;min-height:48px;color:#141414}
.home input[type=range]{flex:1;min-height:44px;max-width:none;width:auto}
.home .bench{border:2px solid #141414;border-radius:10px;background:#fff;padding:12px 14px;margin:0 0 10px}
.home .bench-head{display:flex;gap:10px;align-items:flex-start}
.home .bench-head input[type=checkbox]{width:24px;height:24px;margin-top:2px;flex:none}
.home .bname{font-weight:700}
.home .bsrc{font-size:13px;color:#444}
.home .bdesc{font-size:14px;margin-top:2px;line-height:1.4}
.home .seg{display:inline-flex;border:2px solid #141414;border-radius:999px;overflow:hidden;margin-top:8px}
.home .seg button{border:0;background:#fff;color:#141414;min-height:44px;padding:10px 18px;font-weight:700;cursor:pointer;border-radius:0}
.home .seg button.sel{background:#141414;color:#fff}
.home .chips{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 8px}
.home .chip{min-height:44px;padding:10px 16px;border-radius:999px;border:2px solid #141414;background:#fff;font-weight:700;cursor:pointer;color:#141414}
.home .opt{display:flex;gap:10px;align-items:flex-start;border:2px solid #141414;border-radius:10px;background:#fff;padding:12px 14px;margin:0 0 10px;cursor:pointer}
.home .editor label.opt{display:flex;margin:0 0 10px}
.home .opt input{width:22px;height:22px;margin-top:2px;flex:none}
.home .opt .ot{font-weight:700}
.home .opt .od{font-size:13px;color:#444;line-height:1.4}
.home .addbtn{width:100%;border:2px dashed #141414;background:transparent;border-radius:16px;min-height:52px;font-size:16px;font-weight:700;cursor:pointer;color:#141414}
.home .addbtn:disabled{opacity:.45;cursor:not-allowed}
.home .confirmbox{border-top:1.5px solid #141414;margin-top:14px;padding-top:14px}
.home .linkfield{width:100%;max-width:none !important;text-overflow:ellipsis}
.home .stalebox{opacity:.55}
.home .stickybar{display:none}
@media(max-width:820px){.home .stickybar.on{display:block;position:fixed;left:0;right:0;bottom:0;z-index:30;background:#FBFBF8;border-top:2px solid #141414;padding:10px 16px}.home .stickybar .btn{width:100%;max-width:880px;margin:0 auto;display:flex}}
.home .lfoot{margin-top:56px;padding-top:18px;border-top:1.5px solid #ddd;font-size:12px;line-height:1.5;color:#444;text-align:center}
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
  const body = `<div id="picksRoot" style="display:none"><header><h1>JUST USE THIS MODEL</h1><p id="tagline">We crunch every major benchmark so you don't have to. Pick your settings once, share the link, and your whole team always knows which model to use.</p>
<div class="topbar" id="picksbar" style="display:none">
<button id="customizeBtn">Customize</button>
<button id="shareBtn">Share</button>
<button id="shareLockedBtn">Share Locked Models</button>
<a href="/docs.html"><button type="button">Docs</button></a>
</div></header>
<main id="main"></main></div>
<div class="home" id="landingRoot" style="display:none">
 <div class="wrap">
  <div class="top"><span class="wordmark">JUST USE THIS MODEL</span><a href="/docs.html">How the settings work</a></div>
  <div class="hero">
   <h1>Tell your team which AI model to use.</h1>
   <p class="sub">AI models change every week, and nobody on your team should have to re-litigate which one to use. You decide once what matters - the kind of work, how good the model has to be, and what it may cost. We check the major benchmarks every day and keep one page up to date. You share that page's link, and your team always opens it to the current best model.</p>
   <button class="btn primary" id="createPageBtn">Create my page</button><br>
   <a class="quiet" id="exampleLink" href="#">See an example page first</a>
  </div>
  <section>
   <h3 class="strip">Today's picks, using the recommended settings</h3>
   <a id="proofLink" href="#" style="text-decoration:none;color:inherit"><div id="proofRows"></div></a>
  </section>
  <section>
   <p class="eyebrow">How it works</p>
   <div class="steps">
    <div class="step"><span class="n">1</span> <b>Name your categories</b><p>The kinds of work your team uses AI for.</p></div>
    <div class="step"><span class="n">2</span> <b>Set how good and how cheap</b><p>Pick the benchmarks that judge them, a quality bar, and a price limit.</p></div>
    <div class="step"><span class="n">3</span> <b>Share the link</b><p>Your settings live in the link itself. No accounts, nothing to install, and the picks stay current on their own.</p></div>
   </div>
  </section>
  <section id="setup">
   <p class="eyebrow">Step 1</p>
   <h2 class="sec">Your categories</h2>
   <p style="line-height:1.5;margin:0 0 16px">We start most teams with these three. Rename them, change them, delete them, or add your own - they are a starting point, not a fixed list.</p>
   <div id="catList"></div>
   <button class="addbtn" id="addBtn">+ Add a category</button>
   <p class="help" id="addNote" style="display:none">Up to 6 categories</p>
  </section>
  <section id="linksection">
   <p class="eyebrow">Step 3</p>
   <h2 class="sec">Your link</h2>
   <button class="btn primary" id="createBtn">Create My Link</button>
   <div id="linkBox" style="display:none;margin-top:16px">
    <div id="linkStaleWrap">
     <label for="linkField" style="display:block;font-size:15px;font-weight:700;margin:0 0 6px">Your shareable link</label>
     <input type="text" class="linkfield" id="linkField" readonly>
    </div>
    <p class="err" id="staleNote" style="display:none;color:#141414;font-weight:700">Your settings changed - update the link.</p>
    <p class="help" id="copyHint" style="display:none;font-weight:700;color:#141414">Copy this link</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
     <button class="btn" id="copyBtn">Copy Link</button>
     <a class="btn" id="openLink" href="#" target="_blank" rel="noopener" style="text-decoration:none">Open My Page</a>
    </div>
    <p class="help" id="shareNote" style="display:none">Share it anywhere - whoever opens it sees your categories with today's best model for each.</p>
   </div>
   <div id="lockArea" style="margin-top:28px"></div>
  </section>
  <div class="lfoot">Just Use This Model - open source. Benchmarks by Epoch AI, Artificial Analysis and Design Arena. Prices are input USD per 1M tokens. <a href="/docs.html">How the settings work</a></div>
 </div>
 <div class="stickybar" id="stickyBar"><button class="btn primary" id="stickyBtn">Create My Link</button></div>
</div>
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
let currentMetas = {};
function escHtml(s){ return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
function pickKeys(settings){ return Array.isArray(settings.categoryOrder) && settings.categoryOrder.length ? settings.categoryOrder : CATEGORIES; }
function metaFor(settings, key, idx){
  if(settings.version === 2 && settings.categoryOrder) return { title: settings.categoryNames[key] || key, expl: "", cls: ["chat","code","crazy"][idx % 3] };
  return { title: CAT_META[key].title, expl: CAT_META[key].expl, cls: key };
}
function cardHtml(cat, result, meta){
  meta = meta || CAT_META[cat];
  const cls = meta.cls || cat;
  if(!result || result.status === "none"){
    return '<article class="'+cls+'"><h2>'+escHtml(meta.title)+'</h2><p>'+escHtml(meta.expl)+'</p><div class="model">No Model Fits</div><p class="meta">'+escHtml(result ? result.reason : "No model fits")+(result && result.detail ? '<br>'+escHtml(result.detail) : '')+'</p></article>';
  }
  const m = result.model;
  return '<article class="'+cls+'" data-cat="'+cat+'"><h2>'+escHtml(meta.title)+'</h2><p>'+escHtml(meta.expl)+'</p><div class="model">'+escHtml(m.name)+'</div><p class="meta">'+(result.status==="locked" ? "Locked by this link<br>" : "")+'Score '+(result.score == null ? "n/a" : result.score.toFixed(1))+'<br>Input $'+m.inputPrice+'/1M tokens<br><span style="opacity:.75">OpenRouter: '+escHtml(m.id)+'</span></p><p class="tap">Tap for full ranking</p></article>';
}

function renderPicks(settings){
  document.getElementById("picksbar").style.display = "flex";
  const isV2 = settings.version === 2 && !!settings.categoryOrder;
  document.getElementById("customizeBtn").style.display = isV2 ? "none" : "";
  document.getElementById("shareLockedBtn").style.display = isV2 ? "none" : "";
  const picks = computePicks(MODELS, settings);
  const keys = pickKeys(settings);
  currentMetas = {};
  keys.forEach((key, i) => { currentMetas[key] = metaFor(settings, key, i); });
  main.innerHTML = keys.map((key) => cardHtml(key, picks[key], currentMetas[key])).join("");
  main.querySelectorAll("article[data-cat]").forEach((el) => {
    el.onclick = () => showRanking(el.dataset.cat, picks[el.dataset.cat]);
  });
}
function showRanking(cat, result){
  const title = (currentMetas[cat] || CAT_META[cat]).title;
  if(!result || !result.ranked || !result.ranked.length){ openModal("<h2>"+escHtml(title)+"</h2><p>No ranking available.</p>"); return; }
  const rows = result.ranked.map((r, i) => "<tr><td>"+(i+1)+"</td><td>"+escHtml(r.model.name)+"<br><span style='opacity:.7'>"+escHtml(r.model.id)+"</span></td><td>"+r.score.toFixed(1)+"</td><td>$"+r.model.inputPrice+"</td><td>"+(r.model.outputPrice == null ? "n/a" : "$"+r.model.outputPrice)+"</td></tr>").join("");
  openModal("<h2>"+escHtml(title)+" - full ranking</h2><p>Score is the weighted benchmark average for this link's settings. Prices are USD per 1M tokens; real cost also depends on output tokens and task size.</p><table><tr><th>#</th><th>Model</th><th>Score</th><th>Input $/1M</th><th>Output $/1M</th></tr>"+rows+"</table>");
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

/* ================= Landing / setup (redesign) ================= */
const BENCH_INFO = {
  eci: { name: "Epoch Capabilities Index", source: "by Epoch AI", desc: "One broad score of overall AI capability." },
  aaii: { name: "Artificial Analysis Intelligence Index", source: "by Artificial Analysis", desc: "A blend of reasoning, knowledge, maths and coding tests." },
  aacoding: { name: "Artificial Analysis Coding Agent Index", source: "by Artificial Analysis", desc: "How well models do real coding-agent work." },
  design: { name: "Design Arena Frontend", source: "by Design Arena", desc: "How well models build good-looking web pages." }
};
const MISSING_INFO = [
  ["exclude", "Skip that model", "Safest. Only models with complete data can win."],
  ["reweight", "Judge it on the benchmarks it has", "Its score is worked out from the benchmarks it did take."],
  ["zero", "Count the missing benchmark as zero", "Harshest. Missing data drags its score down."]
];
const MISSING_SUMMARY = { exclude: "Models missing a benchmark are skipped", reweight: "Models are judged on the benchmarks they have", zero: "A missing benchmark counts as zero" };
const PROOF_COLORS = ["#C5FF32", "#FF795E", "#7926EC"];
const MAX_CATS = 6;
const NO_LIMIT = 100000;

let cats = defaultCategoryList();
let openIdx = -1, confirmDeleteIdx = -1, renamingIdx = -1;
let createdUrl = null, linkStale = false;

function summaryFor(c){
  const ids = Object.keys(c.benchmarks);
  const names = ids.map((id) => {
    let n = BENCH_INFO[id].name;
    if(ids.length === 1 && c.benchmarks[id] === 50) n += " (counts half)";
    if(ids.length === 1 && c.benchmarks[id] === 200) n += " (counts double)";
    return n;
  });
  const judged = names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names[names.length - 1] : names[0];
  const price = c.maxPrice >= NO_LIMIT ? "No price limit" : "Up to $" + c.maxPrice + " per 1M tokens";
  return "Judged by the " + judged + " · Quality " + c.minScore + " or better · " + price + " · " + MISSING_SUMMARY[c.missing];
}
function pickNameFor(i){
  const settings = categoryListToSettings(cats);
  const picks = computePicks(MODELS, settings);
  const key = settings.version === 2 ? "c" + (i + 1) : CATEGORIES[i];
  const r = picks[key];
  return r && r.model ? r.model.name : null;
}

function editorHtml(c, idx){
  const bench = BENCHMARK_IDS.map((id) => {
    const info = BENCH_INFO[id];
    const checked = c.benchmarks[id] != null;
    const w = checked ? c.benchmarks[id] : 100;
    const seg = [50, 100, 200].map((wv) => '<button type="button" data-wv="' + wv + '"' + (w === wv ? ' class="sel"' : "") + ">" + ({ 50: "Half", 100: "Normal", 200: "Double" })[wv] + "</button>").join("");
    return '<div class="bench"><div class="bench-head"><input type="checkbox" data-bench="' + id + '"' + (checked ? " checked" : "") + ' aria-label="' + info.name + '"><div>'
      + '<div class="bname">' + info.name + '</div><div class="bsrc">' + info.source + '</div><div class="bdesc">' + info.desc + '</div>'
      + '<div data-segwrap="' + id + '"' + (checked ? "" : ' style="display:none"') + '><span style="font-size:13px;font-weight:700">How much it counts</span><br><span class="seg" data-seg="' + id + '" data-w="' + w + '">' + seg + "</span></div>"
      + "</div></div></div>";
  }).join("");
  const radios = MISSING_INFO.map(([val, title, desc]) =>
    '<label class="opt"><input type="radio" name="missing_' + idx + '" value="' + val + '"' + (c.missing === val ? " checked" : "") + '><span><span class="ot">' + title + '</span><br><span class="od">' + desc + "</span></span></label>").join("");
  const priceVal = c.maxPrice >= NO_LIMIT ? "No limit" : String(c.maxPrice);
  return '<div class="editor">'
    + '<p class="eyebrow">Step 2 - Edit this category</p>'
    + '<label for="ed_name_' + idx + '">Category name</label>'
    + '<input type="text" id="ed_name_' + idx + '" data-ed="name" maxlength="40" value="' + escHtml(c.name) + '">'
    + '<p class="err" data-ederr style="display:none">A category needs a name</p>'
    + '<label>Which benchmarks should judge this category?</label>' + bench
    + '<p class="help">If you pick more than one benchmark, this decides how they are blended into one score.</p>'
    + '<p class="err" data-bencherr style="display:none">Pick at least one benchmark</p>'
    + '<label for="ed_min_' + idx + '">Minimum quality</label>'
    + '<div style="display:flex;gap:12px;align-items:center;max-width:460px"><input type="range" id="ed_min_' + idx + '" data-ed="min" min="0" max="100" step="1" value="' + c.minScore + '"><span data-minval style="font-weight:800;font-size:18px;min-width:2em;text-align:right">' + c.minScore + "</span></div>"
    + '<p class="help">Only models scoring at least this can be picked. 50 is a solid all-rounder; 75 is top tier.</p>'
    + '<label for="ed_price_' + idx + '">Most you will pay</label>'
    + '<div class="chips"><button type="button" class="chip" data-chip="5">$5</button><button type="button" class="chip" data-chip="15">$15</button><button type="button" class="chip" data-chip="30">$30</button><button type="button" class="chip" data-chip="nolimit">No limit</button></div>'
    + '<input type="text" id="ed_price_' + idx + '" data-ed="price" value="' + escHtml(priceVal) + '">'
    + '<p class="help">The input price per 1 million tokens. Models that cost more are never picked.</p>'
    + '<label>If a model has not taken a benchmark you picked</label>' + radios
    + '<div style="margin-top:18px"><button class="btn primary" data-done>Done</button></div>'
    + "</div>";
}

function rowHtml(c, i){
  const pick = pickNameFor(i);
  let head;
  if(renamingIdx === i){
    head = '<div style="flex:1;min-width:220px"><label for="rename_' + i + '" style="display:block;font-size:15px;font-weight:700;margin:0 0 6px">Category name</label>'
      + '<input type="text" id="rename_' + i + '" data-rename maxlength="40" value="' + escHtml(c.name) + '">'
      + '<p class="err" data-renameerr style="display:none">A category needs a name</p>'
      + '<div style="display:flex;gap:8px;margin-top:10px"><button class="btn small primary" data-save-rename>Save</button><button class="btn small" data-cancel-rename>Cancel</button></div></div>';
  } else {
    const delBtn = cats.length <= 1
      ? '<button class="btn small" data-del disabled title="Your page needs at least one category">Delete</button>'
      : '<button class="btn small" data-del>Delete</button>';
    head = '<p class="cat-name">' + escHtml(c.name) + '</p>'
      + '<div class="cat-actions"><button class="btn small" data-edit>' + (openIdx === i ? "Close" : "Edit") + '</button><button class="btn small" data-rename-btn>Rename</button>' + delBtn + "</div>";
  }
  let extra = "";
  if(confirmDeleteIdx === i){
    extra = '<div class="confirmbox"><p style="margin:0 0 10px">Delete &#8216;' + escHtml(c.name) + "&#8217;? This category will not be on your page.</p>"
      + '<div style="display:flex;gap:8px"><button class="btn small primary" data-del-confirm>Delete</button><button class="btn small" data-del-keep>Keep</button></div></div>';
  }
  if(openIdx === i) extra += editorHtml(c, i);
  return '<div class="cat-card" data-card="' + i + '"><div class="cat-head">' + head + "</div>"
    + '<p class="cat-summary">' + escHtml(summaryFor(c)) + "</p>"
    + '<p class="cat-pick">Today&#8217;s pick: ' + (pick ? escHtml(pick) : "none - no model fits these settings yet") + "</p>"
    + extra + "</div>";
}

function markStale(){
  if(createdUrl) linkStale = true;
  refreshLinkUI();
}
function refreshLinkUI(){
  const createBtn = document.getElementById("createBtn");
  createBtn.textContent = linkStale ? "Update My Link" : "Create My Link";
  document.getElementById("linkStaleWrap").className = linkStale ? "stalebox" : "";
  document.getElementById("staleNote").style.display = linkStale ? "" : "none";
  const sticky = document.getElementById("stickyBtn");
  sticky.textContent = createdUrl && !linkStale ? "Copy Link" : (linkStale ? "Update My Link" : "Create My Link");
}

function renderCats(focusEditorName){
  const list = document.getElementById("catList");
  list.innerHTML = cats.map((c, i) => rowHtml(c, i)).join("");
  document.getElementById("addBtn").disabled = cats.length >= MAX_CATS;
  document.getElementById("addNote").style.display = cats.length >= MAX_CATS ? "" : "none";
  list.querySelectorAll("[data-card]").forEach((card) => {
    const i = Number(card.dataset.card);
    const q = (sel) => card.querySelector(sel);
    const editBtn = q("[data-edit]");
    if(editBtn) editBtn.onclick = () => { openIdx = openIdx === i ? -1 : i; confirmDeleteIdx = -1; renderCats(false); };
    const renBtn = q("[data-rename-btn]");
    if(renBtn) renBtn.onclick = () => { renamingIdx = i; renderCats(false); const inp = document.querySelector('[data-rename]'); if(inp){ inp.focus(); inp.select(); } };
    const saveRen = q("[data-save-rename]");
    if(saveRen) saveRen.onclick = () => {
      const inp = q("[data-rename]");
      const val = inp.value.trim();
      if(!val){ q("[data-renameerr]").style.display = ""; inp.focus(); return; }
      cats[i].name = val.slice(0, 40);
      renamingIdx = -1;
      markStale(); renderCats(false); renderLockArea();
    };
    const cancelRen = q("[data-cancel-rename]");
    if(cancelRen) cancelRen.onclick = () => { renamingIdx = -1; renderCats(false); };
    const delBtn = q("[data-del]");
    if(delBtn && !delBtn.disabled) delBtn.onclick = () => { confirmDeleteIdx = i; renderCats(false); };
    const delConfirm = q("[data-del-confirm]");
    if(delConfirm) delConfirm.onclick = () => {
      cats.splice(i, 1);
      confirmDeleteIdx = -1; openIdx = -1; renamingIdx = -1;
      markStale(); renderCats(false); renderLockArea();
    };
    const delKeep = q("[data-del-keep]");
    if(delKeep) delKeep.onclick = () => { confirmDeleteIdx = -1; renderCats(false); };
    if(openIdx === i) wireEditor(card, i);
  });
  if(focusEditorName){
    const inp = list.querySelector('[data-ed="name"]');
    if(inp){ inp.focus(); inp.select(); }
  }
}

function wireEditor(card, i){
  card.querySelectorAll("[data-seg]").forEach((seg) => {
    seg.querySelectorAll("button").forEach((b) => {
      b.onclick = () => { seg.dataset.w = b.dataset.wv; seg.querySelectorAll("button").forEach((x) => x.classList.toggle("sel", x === b)); };
    });
  });
  card.querySelectorAll("[data-bench]").forEach((cb) => {
    cb.onchange = () => {
      const wrap = card.querySelector('[data-segwrap="' + cb.dataset.bench + '"]');
      if(cb.checked){ wrap.style.display = ""; card.querySelector("[data-bencherr]").style.display = "none"; return; }
      const anyChecked = Array.from(card.querySelectorAll("[data-bench]")).some((x) => x.checked);
      if(!anyChecked){ cb.checked = true; card.querySelector("[data-bencherr]").style.display = ""; return; }
      wrap.style.display = "none";
    };
  });
  const min = card.querySelector('[data-ed="min"]');
  min.oninput = () => { card.querySelector("[data-minval]").textContent = min.value; };
  card.querySelectorAll("[data-chip]").forEach((chip) => {
    chip.onclick = () => {
      const price = card.querySelector('[data-ed="price"]');
      price.value = chip.dataset.chip === "nolimit" ? "No limit" : chip.dataset.chip;
    };
  });
  card.querySelector("[data-done]").onclick = () => {
    const nameInp = card.querySelector('[data-ed="name"]');
    const name = nameInp.value.trim();
    if(!name){ card.querySelector("[data-ederr]").style.display = ""; nameInp.focus(); return; }
    const b = {};
    card.querySelectorAll("[data-bench]").forEach((cb) => {
      if(cb.checked){
        const seg = card.querySelector('[data-seg="' + cb.dataset.bench + '"]');
        b[cb.dataset.bench] = Number(seg.dataset.w) || 100;
      }
    });
    if(!Object.keys(b).length){ card.querySelector("[data-bencherr]").style.display = ""; return; }
    const priceRaw = card.querySelector('[data-ed="price"]').value.trim();
    let price = cats[i].maxPrice;
    if(priceRaw.toLowerCase() === "no limit" || priceRaw === "") price = NO_LIMIT;
    else if(Number.isFinite(Number(priceRaw)) && Number(priceRaw) >= 0) price = Number(priceRaw);
    const missingEl = card.querySelector('input[name="missing_' + i + '"]:checked');
    cats[i] = { name: name.slice(0, 40), benchmarks: b, minScore: Number(min.value), maxPrice: price, missing: missingEl ? missingEl.value : cats[i].missing };
    openIdx = -1;
    markStale(); renderCats(false); renderLockArea();
  };
}

function createLink(){
  const settings = categoryListToSettings(cats);
  createdUrl = location.origin + location.pathname + "?" + buildQuery(settings);
  linkStale = false;
  document.getElementById("linkBox").style.display = "";
  document.getElementById("linkField").value = createdUrl;
  document.getElementById("openLink").href = createdUrl;
  document.getElementById("shareNote").style.display = "none";
  document.getElementById("copyHint").style.display = "none";
  refreshLinkUI();
}
async function copyCreatedLink(){
  if(!createdUrl) return;
  const btn = document.getElementById("copyBtn");
  try {
    await navigator.clipboard.writeText(createdUrl);
    btn.textContent = "Copied";
    document.getElementById("shareNote").style.display = "";
    setTimeout(() => { btn.textContent = "Copy Link"; }, 2000);
  } catch {
    const field = document.getElementById("linkField");
    field.focus(); field.select();
    document.getElementById("copyHint").style.display = "";
  }
}

function renderLockArea(){
  const area = document.getElementById("lockArea");
  if(!isDefaultCategoryList(cats)){
    area.innerHTML = '<p class="help">Locked links are only available with the three default categories.</p>';
    return;
  }
  const s = categoryListToSettings(cats);
  const picks = computePicks(MODELS, s);
  const opts = (sel) => MODELS.map((m) => '<option value="' + escHtml(m.id) + '"' + (m.id === sel ? " selected" : "") + ">" + escHtml(m.name) + "</option>").join("");
  area.innerHTML = '<button class="btn small" id="lockToggle">Advanced: lock today&#8217;s exact models instead</button>'
    + '<div id="lockBox" style="display:none;margin-top:14px">'
    + '<p class="help" style="margin-bottom:12px">A locked link always shows exactly these models, even when a better one ships. Most teams should use the normal link above.</p>'
    + CATEGORIES.map((cat) => '<label for="lock_' + cat + '" style="display:block;font-size:15px;font-weight:700;margin:0 0 6px">' + CAT_META[cat].title + '</label><select id="lock_' + cat + '" style="margin-bottom:14px">' + opts(picks[cat].model ? picks[cat].model.id : "") + "</select>").join("")
    + '<div><button class="btn small" id="copyLockBtn">Copy Locked Link</button></div></div>';
  document.getElementById("lockToggle").onclick = () => {
    const box = document.getElementById("lockBox");
    box.style.display = box.style.display === "none" ? "" : "none";
  };
  document.getElementById("copyLockBtn").onclick = async () => {
    const ids = {}; for(const cat of CATEGORIES) ids[cat] = document.getElementById("lock_" + cat).value;
    const url = lockedUrl(location.origin + location.pathname, s, ids);
    const btn = document.getElementById("copyLockBtn");
    try { await navigator.clipboard.writeText(url); btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy Locked Link"; }, 2000); }
    catch { window.prompt("Copy this link", url); }
  };
}

function initLanding(){
  const exampleUrl = location.pathname + "?" + buildQuery(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
  document.getElementById("exampleLink").href = exampleUrl;
  document.getElementById("proofLink").href = exampleUrl;
  const picks = computePicks(MODELS, JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
  document.getElementById("proofRows").innerHTML = defaultCategoryList().map((c, i) => {
    const r = picks[CATEGORIES[i]];
    const line1 = '<span style="font-weight:700">' + escHtml(c.name) + "</span><span>-</span>" + (r && r.model ? "<b>" + escHtml(r.model.name) + "</b>" : "<b>No model fits</b>");
    const line2 = r && r.model ? '<div class="proof-sub"><span>score ' + r.score.toFixed(1) + "</span><span>$" + r.model.inputPrice + " / 1M input</span></div>" : "";
    return '<div class="proof-row" style="border-left:6px solid ' + PROOF_COLORS[i] + '"><div class="proof-line">' + line1 + "</div>" + line2 + "</div>";
  }).join("");
  document.getElementById("createPageBtn").onclick = () => {
    document.getElementById("setup").scrollIntoView({ behavior: "smooth" });
  };
  document.getElementById("addBtn").onclick = () => {
    if(cats.length >= MAX_CATS) return;
    cats.push({ name: "New Category", benchmarks: { eci: 100 }, minScore: 50, maxPrice: 5, missing: "exclude" });
    openIdx = cats.length - 1; confirmDeleteIdx = -1; renamingIdx = -1;
    markStale(); renderCats(true); renderLockArea();
  };
  document.getElementById("createBtn").onclick = createLink;
  document.getElementById("copyBtn").onclick = copyCreatedLink;
  document.getElementById("stickyBtn").onclick = () => {
    if(createdUrl && !linkStale){ copyCreatedLink(); return; }
    createLink();
    document.getElementById("linksection").scrollIntoView({ behavior: "smooth" });
  };
  renderCats(false);
  renderLockArea();
  const bar = document.getElementById("stickyBar");
  const io = new IntersectionObserver((entries) => {
    bar.classList.toggle("on", entries.some((e) => e.isIntersecting));
  }, { threshold: 0.05 });
  io.observe(document.getElementById("setup"));
  io.observe(document.getElementById("linksection"));
}

const parsed = parseSettings(location.search);
if(parsed.hasParams){ document.getElementById("picksRoot").style.display = ""; renderPicks(parsed.settings); }
else { document.getElementById("landingRoot").style.display = ""; initLanding(); }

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
