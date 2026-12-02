# JUST USE THIS MODEL

A shareable link that tells your team which AI model to use for chatting,
coding, and crazy-hard coding - computed from live benchmarks, with all
settings in the URL.

## How it works

- **No database, no accounts, no server state.** Every setting (benchmarks
  + weights, score floor, input-price cap, missing-data mode, optional
  locked models) lives in the URL query string. A link fully describes
  the picks it shows. Full format: the docs page (`dist/docs.html`,
  served at `/docs.html`).
- **The backend only keeps data fresh.** A daily GitHub Action scrapes
  the benchmark sources (Epoch AI ECI, Artificial Analysis Intelligence
  Index + Coding Agent Index, Design Arena) and the OpenRouter price
  catalog, and publishes `data/models.json`: per-benchmark scores
  normalized to 0-100 by a fixed method (raw / best raw in pool * 100),
  plus input and output USD per 1M tokens per model. A model with no
  input price is never published; top models missing prices fail the
  run loudly.
- **One calculation, everywhere.** `src/calc.mjs` computes picks from
  model data + URL settings. The browser runs it; the build-time
  renderer runs the same module to produce the crawler view
  (`dist/bot.html`, served to bot user-agents via `vercel.json`).
  There is no JSON bot API, and malformed URLs never 404 - bad params
  fall back to defaults and the page loads.
- **Pick rule.** Among models at/above the score floor and at/under
  the input-price cap, the highest weighted score wins; ties break to
  the lower input price, then model id. If nothing fits, the card says
  "No Model Fits" and explains why.

## URL settings (v1)

Per category (`chat`, `code`, `crazy`): `<cat>_b` benchmarks+weights
(e.g. `chat_b=eci:60,aaii:40`), `<cat>_min` score floor, `<cat>_max`
input $/1M cap, `<cat>_missing` = `exclude` (default) | `reweight` |
`zero`, and optional `<cat>_lock=<model-id>` to lock an exact model.
`v` omitted means v1; v1 is frozen forever, breaking changes ship as
v2. Parser + serializer: `src/settings.mjs`.

## Local

```sh
npm install
npx playwright install chromium
npm run scrape        # benchmark pools -> data/candidates.json
npm run build-models  # raw model data -> data/models.json (needs network)
npm run render        # static site -> dist/
npm test              # settings parser, calc module, scrape matcher
```

## Layout

- `src/settings.mjs` - URL settings parser/serializer (shared, frozen v1 semantics)
- `src/calc.mjs` - pick calculation (shared by browser + bot renderer)
- `scripts/scrape.mjs` - benchmark scrapers + OpenRouter matching
- `scripts/build-models.mjs` - assembles `data/models.json`, price hard-fail rules
- `scripts/render.mjs` - builds `dist/` (index app, bot.html, docs.html, llms.txt, models.json)
- `.github/workflows/daily.yml` - daily refresh (scrape -> build-models -> render -> commit)

Note: the previous prototype's Supabase recalc system was removed from
this repo. Its database objects (all `ut_`-prefixed) were NOT dropped -
they are simply unused now; removing them is a separate, deliberate
step for the project owner.
