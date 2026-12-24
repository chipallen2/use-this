// scripts/render.mjs - builds the static site for Just Use This Model.
//
// Outputs (dist/):
//   index.html  - the picks app + homepage. With settings params it
//                 computes picks IN THE BROWSER from the embedded model
//                 data, using src/settings.mjs + src/calc.mjs inlined
//                 verbatim - the exact modules this renderer imports.
//                 With no params it shows the homepage (explanation
//                 only: hero, proof strip, How It Works, example).
//   create.html - the category wizard: step 1 of creating a page.
//                 Asks only for the category list, then hands it to
//                 the editor in the usual URL parameter form.
//   edit.html   - the settings editor (the shipped setup UI on its own
//                 page), pre-loaded from the URL, first category open.
//                 Reached from the wizard, or from a picks page's
//                 "Edit this page" link (no wizard on that path).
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
.topbar a button{color:#fff}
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
@media(max-width:820px){footer .foot-line{display:block}footer .foot-sep{display:none}}
/* ---- Landing / setup (redesign): scoped under .home, an overlay that
   covers the picks chrome entirely. Picks page styles above unchanged. */
.home{position:fixed;inset:0;overflow-y:auto;background:#FBFBF8;color:#141414;z-index:20}
.home .wrap{max-width:880px;margin:0 auto;padding:0 20px 64px}
@media(min-width:821px){.home .wrap{padding:0 40px 80px}}
@media(max-width:820px){.home .wrap{padding-bottom:120px}}
.home *{hyphens:none;-webkit-hyphens:none}
.home .top{display:flex;justify-content:space-between;align-items:center;gap:24px;flex-wrap:wrap;min-height:52px;padding:10px 0;border-bottom:3px solid #2345ff}
.home .wordmark{font-size:19px;font-weight:900;letter-spacing:-.02em;color:#141414}
@media(max-width:820px){.home .wordmark{font-size:15px;white-space:nowrap}.home .top a{font-size:14px}}
.home a{color:#2345ff}
.home .top a{font-weight:700;text-decoration:underline;font-size:15px}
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
.home h3.strip{font-size:20px;font-weight:700;margin:0;color:#141414}
.home .proof-head{display:flex;justify-content:space-between;align-items:baseline;gap:16px;flex-wrap:wrap;margin:0 0 12px}
.home .cue{font-size:14px;font-weight:700;white-space:nowrap}
.home section.proofsec{margin-top:40px}
.home .proof-row{position:relative;background:#fff;border:1.5px solid #141414;border-radius:12px;padding:12px 16px 12px 26px;margin:0 0 10px;font-size:15px;color:#141414}
.home .proof-row::before{content:"";position:absolute;left:8px;top:8px;bottom:8px;width:4px;border-radius:99px;background:var(--pc,#141414)}
.home .proof-line{display:flex;gap:8px 12px;flex-wrap:wrap;align-items:baseline}
.home .proof-sub{display:flex;gap:8px 12px;flex-wrap:wrap;align-items:baseline;margin-top:2px;color:#333}
@media(min-width:821px){.home .proof-row{display:flex;align-items:baseline;justify-content:space-between;gap:24px}.home .proof-sub{margin-top:0;text-align:right;justify-content:flex-end}}
.home .proof-row b{font-size:16px}
.home .steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media(max-width:820px){.home .steps{grid-template-columns:1fr}}
.home .step{padding-top:2px}
.home .shead{display:flex;gap:8px;align-items:center}
.home .step .n{display:inline-flex;width:20px;height:20px;flex:none;border-radius:50%;background:#2345ff;color:#fff;font-size:12px;font-weight:900;align-items:center;justify-content:center}
.home .step p{margin:6px 0 0;line-height:1.45;color:#444}
.home .cat-card{background:#fff;border:1.5px solid #141414;border-radius:16px;padding:20px;margin:0 0 12px;color:#141414}
.home .cat-head{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}
.home .cat-name{font-size:20px;font-weight:800;margin:0;line-height:1.2}
.home .cat-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.home .btn.del{background:transparent;border:0;color:#B3261E;min-height:44px;padding:10px 8px;font-weight:700}
.home .btn.del:disabled{color:#999;opacity:1}
.home .cat-summary{margin:8px 0 0;line-height:1.45;color:#333}
.home .sum-clause{white-space:nowrap}
@media(max-width:820px){.home .sum-line{display:block}.home .sum-sep{display:none}.home .sum-line:first-child .sum-clause{white-space:normal}}
.home .cat-pick{margin:6px 0 0;font-weight:700}
.home .editor{background:#F4F4EF;border-top:1px solid #141414;margin:16px -20px -20px;padding:20px;border-radius:0 0 16px 16px}
.home .ed-title{font-size:18px;font-weight:800;margin:0 0 4px;color:#141414}
.home .editor label{display:block;font-size:15px;font-weight:700;margin:18px 0 6px;color:#141414}
.home .editor label:first-child{margin-top:0}
.home .help{font-size:13px;color:#444;margin:6px 0 0;line-height:1.45}
.home .err{color:#b00020;font-size:14px;margin:6px 0 0}
.home input[type=text],.home input[type=number],.home select{width:100%;max-width:480px;padding:12px;border:2px solid #141414;border-radius:10px;font:inherit;background:#fff;min-height:48px;color:#141414}
.home input[type=checkbox]{-webkit-appearance:none;appearance:none;width:26px;height:26px;border:2px solid #141414;border-radius:6px;background:#fff;cursor:pointer}
.home input[type=checkbox]:checked{background-color:#2345ff;border-color:#2345ff;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3 8.5 6.5 12 13 4' fill='none' stroke='white' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");background-size:16px;background-position:center;background-repeat:no-repeat}
.home input[type=radio]{-webkit-appearance:none;appearance:none;width:26px;height:26px;border:2px solid #141414;border-radius:50%;background:#fff;cursor:pointer}
.home input[type=radio]:checked{border-color:#2345ff;background:radial-gradient(circle,#2345ff 0 6px,#fff 7.5px)}
.home input[type=range]{-webkit-appearance:none;appearance:none;flex:1;min-height:44px;max-width:none;width:auto;background:transparent;cursor:pointer}
.home input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:99px;background:var(--track,#ddd)}
.home input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:24px;height:24px;border-radius:50%;background:#141414;border:2px solid #141414;margin-top:-9px}
.home input[type=range]::-moz-range-track{height:6px;border-radius:99px;background:#ddd}
.home input[type=range]::-moz-range-progress{height:6px;border-radius:99px;background:#2345ff}
.home input[type=range]::-moz-range-thumb{width:22px;height:22px;border-radius:50%;background:#141414;border:2px solid #141414}
@media(max-width:820px){.home input[type=range]::-webkit-slider-thumb{width:28px;height:28px;margin-top:-11px}.home input[type=range]::-moz-range-thumb{width:26px;height:26px}}
.home .minrow{display:flex;gap:12px;align-items:center}
.home .minval{font-weight:800;font-size:18px;width:48px;flex:none;text-align:right}
.home .ticks{display:flex;justify-content:space-between;width:calc(100% - 60px);font-size:13px;color:#444;margin-top:2px}
.home .bench{border:2px solid #141414;border-radius:10px;background:#fff;padding:12px 16px;margin:0 0 10px}
.home .bench-head{display:flex;gap:10px;align-items:flex-start}
.home .bench-head input[type=checkbox]{margin-top:2px;flex:none}
.home .bench-main{flex:1;min-width:0}
.home .bench-txt{min-width:0}
.home .bname{font-weight:700;line-height:1.25}
.home .bsrc{font-size:13px;color:#444;line-height:1.25}
.home .bdesc{font-size:14px;margin-top:1px;line-height:1.3}
.home .segwrap{display:flex;align-items:center;gap:10px;margin-top:8px;flex-wrap:wrap}
@media(max-width:820px){.home .seg button{padding:10px 10px;font-size:15px}}
.home .seglabel{font-size:13px;font-weight:700;white-space:nowrap}
.home .seg{display:inline-flex;border:2px solid #141414;border-radius:999px;overflow:hidden}
.home .seg button{border:0;background:#fff;color:#141414;min-height:44px;padding:10px 18px;font-weight:700;cursor:pointer;border-radius:0}
.home .seg button.sel{background:#141414;color:#fff}
@media(min-width:821px){.home .bench-main{display:flex;gap:16px;align-items:center}.home .bench-txt{flex:1}.home .segwrap{margin-top:0;flex:none}}
.home .chips{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 8px}
.home .chip{min-height:44px;padding:10px 16px;border-radius:999px;border:2px solid #141414;background:#fff;font-weight:700;cursor:pointer;color:#141414}
.home .chip.sel{background:#141414;color:#fff}
.home .pricewrap{position:relative;max-width:480px}
.home .pricewrap input{max-width:480px;padding-left:28px;padding-right:104px}
.home .price-pre{position:absolute;left:12px;top:50%;transform:translateY(-50%);font-weight:700;color:#141414;pointer-events:none}
.home .price-suf{position:absolute;right:12px;top:50%;transform:translateY(-50%);font-size:13px;color:#666;pointer-events:none}
@media(max-width:820px){.home .pricewrap{max-width:none}}
.home .opt{display:flex;gap:10px;align-items:center;border:2px solid #141414;border-radius:10px;background:#fff;padding:12px;margin:0 0 10px;cursor:pointer}
.home .editor label.opt{display:flex;margin:0 0 10px}
.home .opt input{flex:none;margin:0}
.home .opt .ot{font-weight:700}
.home .opt .od{font-size:13px;color:#444;line-height:1.4}
.home .edfoot{position:sticky;bottom:0;background:#F4F4EF;border-top:1px solid #ddd;margin:18px -20px -20px;padding:12px 20px;display:flex;justify-content:flex-end}
.home .edfoot .btn{min-width:120px}
@media(max-width:820px){.home .edfoot .btn{width:100%;min-height:48px}}
.home .addbtn{width:100%;border:2px dashed #141414;background:transparent;border-radius:16px;height:52px;font-size:16px;font-weight:700;cursor:pointer;color:#141414;display:flex;align-items:center;gap:10px;padding:0 20px;text-align:left}
.home .addbtn .plus{width:24px;height:24px;flex:none;border:2px solid #2345ff;border-radius:50%;color:#2345ff;display:inline-flex;align-items:center;justify-content:center;font-weight:900;line-height:1}
.home .addbtn:disabled{opacity:.45;cursor:not-allowed}
.home .confirmbox{border-top:1.5px solid #141414;margin-top:14px;padding-top:14px}
.home .linkfield{width:100%;max-width:none !important;text-overflow:ellipsis}
.home .texttoggle{background:none;border:0;color:#2345ff;font:inherit;font-size:15px;font-weight:700;cursor:pointer;padding:10px 4px;min-height:44px;text-decoration:underline}
.home .advtoggle{background:none;border:0;color:#141414;font:inherit;font-size:15px;cursor:pointer;padding:0;min-height:44px;text-align:left}
.home .stalebox{opacity:.55}
.home .stickybar{display:none}
@media(max-width:820px){.home .stickybar.on{display:block;position:fixed;left:0;right:0;bottom:0;z-index:30;background:#FBFBF8;border-top:2px solid #141414;padding:10px 16px}.home .stickybar .btn{width:100%;max-width:880px;margin:0 auto;display:flex}}
.home .lfoot{margin-top:56px;padding-top:18px;border-top:1.5px solid #ddd;font-size:12px;line-height:1.5;color:#444;text-align:left}
.home .lfoot a{white-space:nowrap}
@media(max-width:820px){.home .lfoot .foot-line{display:block}.home .lfoot .foot-sep{display:none}}
.home .wiz-row{background:#fff;border:1.5px solid #141414;border-radius:16px;padding:10px 16px;margin:0 0 12px}
.home .wiz-line{display:flex;gap:16px;align-items:center}
.home input[type=text].wiz-name{flex:1;min-width:0;max-width:none;min-height:44px;padding-top:10px;padding-bottom:10px}
.home .backline{margin:18px 0 0;font-weight:700}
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
<footer>Just Use This Model - open source. Benchmarks: Epoch AI (ECI), Artificial Analysis, Design Arena. Prices: input USD per 1M tokens. <a href="/docs.html">Settings docs</a><br><span class="foot-line">Just Use This Model - a <a href="https://chipperlabs.co">Chipper Labs</a> brand.</span><span class="foot-sep"> </span><span class="foot-line">© 2026 Chipper Labs LLC</span></footer>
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

// ---- Shared client JS chunks ----
// Inlined into every app page: the model data plus src/settings.mjs and
// src/calc.mjs verbatim (via sharedJs), so every page interprets URLs
// and computes picks identically.
const clientPreamble = `const MODELS = ${JSON.stringify(models)};
const GENERATED_AT = ${JSON.stringify(data.generatedAt)};
${sharedJs}
const PROOF_COLORS = ["#C5FF32", "#FF795E", "#7926EC"];
const NO_LIMIT = 100000;
function escHtml(s){ return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }`;

// The settings editor's client code: category cards, the per-category
// editor, link creation and the lock area - the shipped landing setup,
// moved to its own page by the split (UX-SPEC-SPLIT). Used by edit.html
// only. The including page defines LINK_BASE (shareable links always
// point at the picks page) and CAT_META before this chunk.
const EDITOR_JS = `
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
const MAX_CATS = 6;

let cats = defaultCategoryList();
let openIdx = -1, confirmDeleteIdx = -1;
let createdUrl = null, linkStale = false, showFullLink = false;
const stickyState = { setup: false, link: false };

function summaryClauses(c){
  const ids = Object.keys(c.benchmarks);
  const names = ids.map((id) => {
    let n = BENCH_INFO[id].name;
    if(ids.length === 1 && c.benchmarks[id] === 50) n += " (counts half)";
    if(ids.length === 1 && c.benchmarks[id] === 200) n += " (counts double)";
    return n;
  });
  const judged = names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names[names.length - 1] : names[0];
  const price = c.maxPrice >= NO_LIMIT ? "No price limit" : "Up to $" + c.maxPrice + " per 1M tokens";
  return ["Judged by the " + judged, "Quality " + c.minScore + " or better", price, MISSING_SUMMARY[c.missing]];
}
function summaryFor(c){ return summaryClauses(c).join(" · "); }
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
    return '<div class="bench"><div class="bench-head"><input type="checkbox" data-bench="' + id + '"' + (checked ? " checked" : "") + ' aria-label="' + info.name + '"><div class="bench-main"><div class="bench-txt">'
      + '<div class="bname">' + info.name + '</div><div class="bsrc">' + info.source + '</div><div class="bdesc">' + info.desc + '</div></div>'
      + '<div class="segwrap" data-segwrap="' + id + '"' + (checked ? "" : ' style="display:none"') + '><span class="seglabel">How much it counts</span><span class="seg" data-seg="' + id + '" data-w="' + w + '">' + seg + "</span></div>"
      + "</div></div></div>";
  }).join("");
  const radios = MISSING_INFO.map(([val, title, desc]) =>
    '<label class="opt"><input type="radio" name="missing_' + idx + '" value="' + val + '"' + (c.missing === val ? " checked" : "") + '><span><span class="ot">' + title + '</span><br><span class="od">' + desc + "</span></span></label>").join("");
  const priceVal = c.maxPrice >= NO_LIMIT ? "No limit" : String(c.maxPrice);
  return '<div class="editor">'
    + '<p class="ed-title">Edit this category</p>'
    + '<label for="ed_name_' + idx + '">Category name</label>'
    + '<input type="text" id="ed_name_' + idx + '" data-ed="name" maxlength="40" value="' + escHtml(c.name) + '">'
    + '<p class="err" data-ederr style="display:none">A category needs a name</p>'
    + '<label>Which benchmarks should judge this category?</label>'
    + '<p class="help" style="margin:0 0 10px">If you pick more than one benchmark, this decides how they are blended into one score.</p>'
    + bench
    + '<p class="err" data-bencherr style="display:none">Pick at least one benchmark</p>'
    + '<label for="ed_min_' + idx + '">Minimum quality</label>'
    + '<div class="minrow"><input type="range" id="ed_min_' + idx + '" data-ed="min" min="0" max="100" step="1" value="' + c.minScore + '"><span class="minval" data-minval>' + c.minScore + "</span></div>"
    + '<div class="ticks"><span>0</span><span>100</span></div>'
    + '<p class="help">Only models scoring at least this can be picked. 50 is a solid all-rounder; 75 is top tier.</p>'
    + '<label for="ed_price_' + idx + '">Most you will pay</label>'
    + '<div class="chips"><button type="button" class="chip" data-chip="5">$5</button><button type="button" class="chip" data-chip="15">$15</button><button type="button" class="chip" data-chip="30">$30</button><button type="button" class="chip" data-chip="nolimit">No limit</button></div>'
    + '<div class="pricewrap"><span class="price-pre" data-pricepre>$</span><input type="text" id="ed_price_' + idx + '" data-ed="price" value="' + escHtml(priceVal) + '"><span class="price-suf" data-pricesuf>per 1M tokens</span></div>'
    + '<p class="help">The input price per 1 million tokens. Models that cost more are never picked.</p>'
    + '<label>If a model has not taken a benchmark you picked</label>' + radios
    + '<div class="edfoot"><button class="btn primary" data-done>Done</button></div>'
    + "</div>";
}

function rowHtml(c, i){
  const isOpen = openIdx === i;
  let head, body = "";
  if(isOpen){
    head = '<p class="cat-name">' + escHtml(c.name) + '</p>'
      + '<div class="cat-actions"><button class="btn small" data-edit>Close</button></div>';
  } else {
    const pick = pickNameFor(i);
    const delBtn = cats.length <= 1
      ? '<button class="btn del" data-del disabled title="Your page needs at least one category">Delete</button>'
      : '<button class="btn del" data-del>Delete</button>';
    head = '<p class="cat-name">' + escHtml(c.name) + '</p>'
      + '<div class="cat-actions"><button class="btn small" data-edit>Edit</button>' + delBtn + "</div>";
    const cl = summaryClauses(c);
    const summary = '<span class="sum-line"><span class="sum-clause">' + escHtml(cl[0]) + '</span></span><span class="sum-sep"> · </span>'
      + '<span class="sum-line">' + cl.slice(1).map((x) => '<span class="sum-clause">' + escHtml(x) + "</span>").join(" · ") + "</span>";
    body = '<p class="cat-summary">' + summary + "</p>"
      + '<p class="cat-pick">Today&#8217;s pick: ' + (pick ? escHtml(pick) : "none - no model fits these settings yet") + "</p>";
  }
  let extra = "";
  if(confirmDeleteIdx === i){
    extra = '<div class="confirmbox"><p style="margin:0 0 10px">Delete &#8216;' + escHtml(c.name) + "&#8217;? This category will not be on your page.</p>"
      + '<div style="display:flex;gap:8px"><button class="btn small primary" data-del-confirm>Delete</button><button class="btn small" data-del-keep>Keep</button></div></div>';
  }
  if(isOpen) extra += editorHtml(c, i);
  return '<div class="cat-card" data-card="' + i + '"><div class="cat-head">' + head + "</div>"
    + body + extra + "</div>";
}

function markStale(){
  if(createdUrl) linkStale = true;
  refreshLinkUI();
}
function refreshLinkUI(){
  const createBtn = document.getElementById("createBtn");
  createBtn.textContent = linkStale ? "Update my link" : "Get my link";
  document.getElementById("linkStaleWrap").className = linkStale ? "stalebox" : "";
  document.getElementById("staleNote").style.display = linkStale ? "" : "none";
  const sticky = document.getElementById("stickyBtn");
  sticky.textContent = createdUrl && !linkStale ? "Copy Link" : (linkStale ? "Update my link" : "Create my link");
}
function updateSticky(){
  const bar = document.getElementById("stickyBar");
  if(!bar) return;
  bar.classList.toggle("on", stickyState.setup && !stickyState.link && openIdx < 0);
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
    const delBtn = q("[data-del]");
    if(delBtn && !delBtn.disabled) delBtn.onclick = () => { confirmDeleteIdx = i; renderCats(false); };
    const delConfirm = q("[data-del-confirm]");
    if(delConfirm) delConfirm.onclick = () => {
      cats.splice(i, 1);
      confirmDeleteIdx = -1; openIdx = -1;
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
  updateSticky();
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
  const paintRange = () => {
    min.style.setProperty("--track", "linear-gradient(90deg,#2345ff " + min.value + "%,#ddd " + min.value + "%)");
    card.querySelector("[data-minval]").textContent = min.value;
  };
  min.oninput = paintRange;
  paintRange();
  const price = card.querySelector('[data-ed="price"]');
  const syncPrice = () => {
    const raw = price.value.trim();
    const num = Number(raw);
    const isNoLimit = raw.toLowerCase() === "no limit";
    card.querySelectorAll("[data-chip]").forEach((chip) => {
      const cv = chip.dataset.chip;
      const match = cv === "nolimit" ? isNoLimit : (Number.isFinite(num) && raw !== "" && num === Number(cv));
      chip.classList.toggle("sel", match);
    });
    card.querySelector("[data-pricepre]").style.display = isNoLimit ? "none" : "";
    card.querySelector("[data-pricesuf]").style.display = isNoLimit ? "none" : "";
  };
  price.addEventListener("input", syncPrice);
  card.querySelectorAll("[data-chip]").forEach((chip) => {
    chip.onclick = () => {
      price.value = chip.dataset.chip === "nolimit" ? "No limit" : chip.dataset.chip;
      syncPrice();
    };
  });
  syncPrice();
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

function maskUrl(u){
  const q = u.indexOf("?");
  if(q < 0 || u.length - q <= 14) return u;
  return u.slice(0, q + 1) + "..." + u.slice(-10);
}
function paintLinkField(){
  const field = document.getElementById("linkField");
  field.value = showFullLink ? createdUrl : maskUrl(createdUrl);
  document.getElementById("fullLinkToggle").textContent = showFullLink ? "Hide full link" : "Show full link";
}
function createLink(){
  const settings = categoryListToSettings(cats);
  createdUrl = LINK_BASE + "?" + buildQuery(settings);
  linkStale = false;
  showFullLink = false;
  document.getElementById("linkBox").style.display = "";
  paintLinkField();
  document.getElementById("openLink").href = createdUrl;
  document.getElementById("shareNote").style.display = "";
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
    showFullLink = true;
    paintLinkField();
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
  area.innerHTML = '<button class="advtoggle" id="lockToggle">Advanced: lock today&#8217;s exact models instead <span data-chev>&#9662;</span></button>'
    + '<div id="lockBox" style="display:none;margin-top:14px">'
    + '<p class="help" style="margin-bottom:12px">A locked link always shows exactly these models, even when a better one ships. Most teams should use the normal link above.</p>'
    + CATEGORIES.map((cat) => '<label for="lock_' + cat + '" style="display:block;font-size:15px;font-weight:700;margin:0 0 6px">' + CAT_META[cat].title + '</label><select id="lock_' + cat + '" style="margin-bottom:14px">' + opts(picks[cat].model ? picks[cat].model.id : "") + "</select>").join("")
    + '<div><button class="btn small" id="copyLockBtn">Copy Locked Link</button></div></div>';
  document.getElementById("lockToggle").onclick = () => {
    const box = document.getElementById("lockBox");
    const opening = box.style.display === "none";
    box.style.display = opening ? "" : "none";
    document.querySelector("#lockToggle [data-chev]").innerHTML = opening ? "&#9652;" : "&#9662;";
  };
  document.getElementById("copyLockBtn").onclick = async () => {
    const ids = {}; for(const cat of CATEGORIES) ids[cat] = document.getElementById("lock_" + cat).value;
    const url = lockedUrl(LINK_BASE, s, ids);
    const btn = document.getElementById("copyLockBtn");
    try { await navigator.clipboard.writeText(url); btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy Locked Link"; }, 2000); }
    catch { window.prompt("Copy this link", url); }
  };
}
`;

// ---- index.html: homepage (explanation only) + picks app ----
{
  const body = `<div id="picksRoot" style="display:none"><header><h1>JUST USE THIS MODEL</h1><p id="tagline">We crunch every major benchmark so you don't have to. Pick your settings once, share the link, and your whole team always knows which model to use.</p>
<div class="topbar" id="picksbar" style="display:none">
<a id="editPageLink" href="/edit.html"><button type="button">Edit this page</button></a>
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
   <p class="sub">AI models change every week. Decide once what matters - the kind of work, how good the model has to be, and what it may cost - and we check the major benchmarks every day to keep your page's picks current. Share the link; your team always opens it to today's best model.</p>
   <button class="btn primary" id="createPageBtn">Create my page</button><br>
   <a class="quiet" id="exampleLink" href="#">See an example page first</a>
  </div>
  <section class="proofsec">
   <div class="proof-head"><h3 class="strip">Today's picks, using the recommended settings</h3><a class="cue" id="proofCue" href="#">Example page &#8594;</a></div>
   <a id="proofLink" href="#" style="text-decoration:none;color:inherit"><div id="proofRows"></div></a>
  </section>
  <section>
   <p class="eyebrow">How it works</p>
   <div class="steps">
    <div class="step"><div class="shead"><span class="n">1</span><b>Name your categories</b></div><p>The kinds of work your team uses AI for.</p></div>
    <div class="step"><div class="shead"><span class="n">2</span><b>Set how good and how cheap</b></div><p>Pick the benchmarks that judge them, a quality bar, and a price limit.</p></div>
    <div class="step"><div class="shead"><span class="n">3</span><b>Share the link</b></div><p>Your settings live in the link itself. No accounts, nothing to install, and the picks stay current on their own.</p></div>
   </div>
  </section>
  <div class="lfoot">Just Use This Model - open source. Benchmarks by Epoch AI, Artificial Analysis and Design Arena. Prices are input USD per 1M tokens. <a href="/docs.html">How the settings work</a><br><span class="foot-line">Just Use This Model - a <a href="https://chipperlabs.co">Chipper Labs</a> brand.</span><span class="foot-sep"> </span><span class="foot-line">© 2026 Chipper Labs LLC</span></div>
 </div>
</div>
<div class="modal" id="modal"><div class="modal-card"><button class="close" id="modalClose" aria-label="Close">&times;</button><div id="modalBody"></div></div></div>
<script>
${clientPreamble}

const main = document.getElementById("main");
const modal = document.getElementById("modal");
const modalBody = document.getElementById("modalBody");
function openModal(html){ modalBody.innerHTML = html; modal.classList.add("open"); }
document.getElementById("modalClose").onclick = () => modal.classList.remove("open");
modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.remove("open"); });

const CAT_META = ${JSON.stringify(CAT_META)};
let currentMetas = {};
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

function initLanding(){
  const exampleUrl = location.pathname + "?" + buildQuery(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
  document.getElementById("exampleLink").href = exampleUrl;
  document.getElementById("proofLink").href = exampleUrl;
  document.getElementById("proofCue").href = exampleUrl;
  const picks = computePicks(MODELS, JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
  document.getElementById("proofRows").innerHTML = defaultCategoryList().map((c, i) => {
    const r = picks[CATEGORIES[i]];
    const line1 = '<span style="font-weight:700">' + escHtml(c.name) + "</span><span>-</span>" + (r && r.model ? "<b>" + escHtml(r.model.name) + "</b>" : "<b>No model fits</b>");
    let line2 = "";
    if(r && r.model){
      const cap = c.maxPrice >= NO_LIMIT ? "" : "<span>Up to $" + c.maxPrice + "</span>";
      line2 = '<div class="proof-sub"><span>score ' + r.score.toFixed(1) + "</span><span>$" + r.model.inputPrice + " / 1M input</span><span>Quality " + c.minScore + " or better</span>" + cap + "</div>";
    }
    return '<div class="proof-row" style="--pc:' + PROOF_COLORS[i] + '"><div class="proof-line">' + line1 + "</div>" + line2 + "</div>";
  }).join("");
  document.getElementById("createPageBtn").onclick = () => { location.href = "/create.html"; };
}

const parsed = parseSettings(location.search);
document.getElementById("editPageLink").href = "/edit.html" + location.search;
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

// ---- create.html: the category wizard (UX-SPEC-SPLIT S2-S3) ----
// Full page, not a popup. Asks only for the category list; Continue
// hands the list to the editor in the usual URL parameter form.
{
  const body = `<div class="home" id="wizardRoot">
 <div class="wrap">
  <div class="top"><span class="wordmark">JUST USE THIS MODEL</span><a href="/docs.html">How the settings work</a></div>
  <p class="backline"><a href="/">Back</a></p>
  <h1>Name your categories</h1>
  <p class="sub">The kinds of work your team uses AI for. Start with ours, change them, or add your own.</p>
  <div id="wizList"></div>
  <p class="help" id="wizMinNote" style="display:none">Your page needs at least one category</p>
  <button class="addbtn" id="wizAdd">+ Add a category</button>
  <div style="margin-top:26px"><button class="btn primary" id="wizContinue">Continue to settings</button></div>
  <div class="lfoot">Just Use This Model - open source. Benchmarks by Epoch AI, Artificial Analysis and Design Arena. Prices are input USD per 1M tokens. <a href="/docs.html">How the settings work</a><br><span class="foot-line">Just Use This Model - a <a href="https://chipperlabs.co">Chipper Labs</a> brand.</span><span class="foot-sep"> </span><span class="foot-line">© 2026 Chipper Labs LLC</span></div>
 </div>
</div>
<script>
${clientPreamble}

const MAX_CATS = 6;
let wiz = defaultCategoryList();

function wizRowHtml(c, i){
  const rm = wiz.length <= 1
    ? '<button class="btn del" data-wremove disabled title="Your page needs at least one category">Remove</button>'
    : '<button class="btn del" data-wremove>Remove</button>';
  return '<div class="wiz-row" data-wrow="' + i + '"><div class="wiz-line">'
    + '<input type="text" class="wiz-name" data-wname maxlength="40" value="' + escHtml(c.name) + '" aria-label="Category name">'
    + rm + "</div>"
    + '<p class="err" data-werr style="display:none"></p></div>';
}

function renderWiz(focusIdx){
  const list = document.getElementById("wizList");
  list.innerHTML = wiz.map((c, i) => wizRowHtml(c, i)).join("");
  const add = document.getElementById("wizAdd");
  if(wiz.length >= MAX_CATS){ add.disabled = true; add.textContent = "Up to 6 categories"; }
  else { add.disabled = false; add.textContent = "+ Add a category"; }
  document.getElementById("wizMinNote").style.display = wiz.length <= 1 ? "" : "none";
  list.querySelectorAll("[data-wrow]").forEach((row) => {
    const i = Number(row.dataset.wrow);
    const inp = row.querySelector("[data-wname]");
    inp.addEventListener("blur", () => commitWizName(i));
    inp.addEventListener("keydown", (e) => { if(e.key === "Enter"){ e.preventDefault(); inp.blur(); } });
    const rm = row.querySelector("[data-wremove]");
    if(rm && !rm.disabled) rm.onclick = () => { wiz.splice(i, 1); renderWiz(-1); };
  });
  if(focusIdx >= 0){
    const inp = list.querySelector('[data-wrow="' + focusIdx + '"] [data-wname]');
    if(inp){ inp.focus(); inp.select(); }
  }
}

function commitWizName(i){
  const row = document.querySelector('[data-wrow="' + i + '"]');
  if(!row) return;
  const inp = row.querySelector("[data-wname]");
  const err = row.querySelector("[data-werr]");
  const raw = inp.value.trim().slice(0, 40);
  if(!raw){
    inp.value = wiz[i].name;
    err.textContent = "A category needs a name";
    err.style.display = "";
    return;
  }
  if(wiz.some((c, j) => j !== i && c.name.toLowerCase() === raw.toLowerCase())){
    inp.value = wiz[i].name;
    err.textContent = "You already have a category called that";
    err.style.display = "";
    return;
  }
  err.style.display = "none";
  wiz[i].name = raw;
  inp.value = raw;
}

document.getElementById("wizAdd").onclick = () => {
  if(wiz.length >= MAX_CATS) return;
  const taken = new Set(wiz.map((c) => c.name.toLowerCase()));
  let name = "New Category", n = 2;
  while(taken.has(name.toLowerCase())){ name = "New Category " + n; n += 1; }
  wiz.push({ name: name, benchmarks: { eci: 100 }, minScore: 50, maxPrice: 5, missing: "exclude" });
  renderWiz(wiz.length - 1);
};
document.getElementById("wizContinue").onclick = () => {
  location.href = "/edit.html?" + buildQuery(categoryListToSettings(wiz));
};
renderWiz(-1);
</script>`;
  writeFileSync(`${OUTDIR}/create.html`, pageShell({ title: "Just Use This Model - Name Your Categories", body }));
}

// ---- edit.html: the settings editor (UX-SPEC-SPLIT S4) ----
// The shipped editor, on its own page. Entry state: pre-loaded from
// the URL (the wizard's hand-off, or a picks page's Edit this page
// link), first category open. No wizard on this path, ever.
{
  const body = `<div class="home" id="editorRoot">
 <div class="wrap">
  <div class="top"><span class="wordmark">JUST USE THIS MODEL</span><a href="/docs.html">How the settings work</a></div>
  <h1>Set up your page</h1>
  <p class="sub">Fine-tune each category, or just grab your link - the defaults are ready to go.</p>
  <section id="setup" style="margin-top:36px">
   <div id="catList"></div>
   <button class="addbtn" id="addBtn"><span class="plus">+</span> Add a category</button>
   <p class="help" id="addNote" style="display:none">Up to 6 categories</p>
  </section>
  <section id="linksection">
   <h2 class="sec">Your link</h2>
   <p style="line-height:1.5;margin:0 0 16px;max-width:36em">This link always shows today's best model for each of your categories. Send it to your team once; the picks update on their own.</p>
   <button class="btn primary" id="createBtn">Get my link</button>
   <div id="linkBox" style="display:none;margin-top:16px">
    <div id="linkStaleWrap">
     <label for="linkField" style="display:block;font-size:15px;font-weight:700;margin:0 0 6px">Your shareable link</label>
     <input type="text" class="linkfield" id="linkField" readonly>
    </div>
    <p class="err" id="staleNote" style="display:none;color:#141414;font-weight:700">Your settings changed - update the link.</p>
    <p class="help" id="copyHint" style="display:none;font-weight:700;color:#141414">Copy this link</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px">
     <button class="btn" id="copyBtn">Copy Link</button>
     <a class="btn" id="openLink" href="#" target="_blank" rel="noopener" style="text-decoration:none">Open My Page</a>
     <button class="texttoggle" id="fullLinkToggle">Show full link</button>
    </div>
    <p class="help" id="shareNote" style="display:none">Share it anywhere - whoever opens it sees your categories with today's best model for each.</p>
   </div>
   <div id="lockArea" style="margin-top:28px"></div>
  </section>
  <div class="lfoot">Just Use This Model - open source. Benchmarks by Epoch AI, Artificial Analysis and Design Arena. Prices are input USD per 1M tokens. <a href="/docs.html">How the settings work</a><br><span class="foot-line">Just Use This Model - a <a href="https://chipperlabs.co">Chipper Labs</a> brand.</span><span class="foot-sep"> </span><span class="foot-line">© 2026 Chipper Labs LLC</span></div>
 </div>
 <div class="stickybar" id="stickyBar"><button class="btn primary" id="stickyBtn">Create my link</button></div>
</div>
<script>
${clientPreamble}
const CAT_META = ${JSON.stringify(CAT_META)};
const LINK_BASE = location.origin + "/";
${EDITOR_JS}

function initEditor(){
  document.getElementById("addBtn").onclick = () => {
    if(cats.length >= MAX_CATS) return;
    cats.push({ name: "New Category", benchmarks: { eci: 100 }, minScore: 50, maxPrice: 5, missing: "exclude" });
    openIdx = cats.length - 1; confirmDeleteIdx = -1;
    markStale(); renderCats(true); renderLockArea();
  };
  document.getElementById("createBtn").onclick = createLink;
  document.getElementById("copyBtn").onclick = copyCreatedLink;
  document.getElementById("fullLinkToggle").onclick = () => { showFullLink = !showFullLink; paintLinkField(); };
  document.getElementById("stickyBtn").onclick = () => {
    if(createdUrl && !linkStale){ copyCreatedLink(); return; }
    createLink();
    document.getElementById("linksection").scrollIntoView({ behavior: "smooth" });
  };
  renderCats(false);
  renderLockArea();
  const io = new IntersectionObserver((entries) => {
    for(const e of entries){
      if(e.target.id === "setup") stickyState.setup = e.isIntersecting;
      if(e.target.id === "linksection") stickyState.link = e.isIntersecting;
    }
    updateSticky();
  }, { threshold: 0.05 });
  io.observe(document.getElementById("setup"));
  io.observe(document.getElementById("linksection"));
}

// Entry state (spec S4): the URL is the state - the wizard's chosen
// list with default settings, or an existing link's settings. First
// category open so the user lands touching the list they just chose.
cats = settingsToCategoryList(parseSettings(location.search).settings);
openIdx = 0;
initEditor();
</script>`;
  writeFileSync(`${OUTDIR}/edit.html`, pageShell({ title: "Just Use This Model - Set Up Your Page", body }));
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
console.log(`rendered dist: index.html (homepage+picks), create.html (wizard), edit.html (editor), bot.html (default picks, ${models.length} models), docs.html, models.json`);
