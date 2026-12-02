# Agent rules for this repo

## What this project is

Just Use This Model: a shareable-link site that tells a team which AI
model to use for chatting, coding, and hard coding. All settings live
in the URL; there is no database and no user state. The calculation in
`src/calc.mjs` is the single source of truth for picks - the browser
and the crawler renderer run the same module.

## How to use the site as an agent

- Fetch `https://justusethismodel.com/llms.txt` for the current
  default-settings picks in plain text.
- Fetch `https://justusethismodel.com/models.json` for the raw data:
  every model's normalized benchmark scores (0-100) and input/output
  USD per 1M tokens.
- To compute picks for custom settings, build a URL per the docs at
  `https://justusethismodel.com/docs.html` (or read `src/settings.mjs`)
  and evaluate it with `src/calc.mjs` against `models.json`. Do not
  invent a JSON picks API - there is none, by design; crawlers get the
  server-rendered `bot.html` with default settings.

## Rules when changing code

- **v1 URL semantics are frozen.** Never change what an existing v1
  parameter means or how `src/settings.mjs` parses it. Breaking
  changes ship as `v=2` alongside v1.
- **One calc module.** Any change to pick logic goes in `src/calc.mjs`
  only, so browser and bot views cannot drift. Add tests in
  `tests/calc.test.mjs` / `tests/settings.test.mjs` for every change.
- **Prices are input USD per 1M tokens** from provider pricing, never
  from benchmarks. Never reintroduce cost-per-task estimates.
- **Data refresh must fail loudly** on missing input prices (see
  `scripts/build-models.mjs`); never publish a model without one.
- Keep the site stateless: no database, no cookies-for-settings, no
  server-side per-user anything. Settings in the URL only.
