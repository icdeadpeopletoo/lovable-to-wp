# lovable-to-wp

Converts a Lovable project (React + Vite + Tailwind + shadcn, exported to GitHub) into a native WordPress block theme.

## Status

| Stage | State |
| --- | --- |
| Ingest (local folder or git URL) | Done |
| Analyze routes (React Router, lazy, `@/` and nested routes; app areas skipped) | Done |
| Analyze design tokens (shadcn CSS variables, Tailwind fonts and container) | Done |
| Detect Supabase usage (tables, auth, functions, storage) | Done |
| Live-site mode: routes from sitemap.xml, tokens from compiled CSS | Done |
| Render pages (headless Chrome) and map them to core blocks, keeping Tailwind classes | Done |
| SEO: titles, descriptions, OG tags, JSON-LD (own output, or Yoast / Rank Math fields) | Done |
| Emit block theme (theme.json v3, templates, header/footer parts, CSS) and page import script | Done |
| FAQ accordions to native details blocks; forms submit to WordPress (leads, email, webhook, UTM); Radix checkboxes | Done |
| Images imported into the media library on install | Done |
| Repeated pages (/guides/x, /sa/x) become custom post types | Done |
| Custom React widgets (quizzes, calculators) as islands: needs source code | Next |
| Visual QA score (`l2wp qa`): content, layout and first-screen pixel match per page, desktop and mobile | Done |

## Usage

```bash
npm install
# From a published site (no source needed):
NODE_USE_ENV_PROXY=1 npm run dev -- convert --url https://example.co.za --max-pages 20 -o out
# From source (routes, tokens, Supabase analysis) plus the live site for page content:
npm run dev -- convert <path-or-git-url> --url https://example.co.za -o out
# then on a WordPress site:
#   copy out/<theme> to wp-content/themes/, activate it
#   wp eval-file wp-content/themes/<theme>/content/import.php
```

`npm run dev -- analyze <source>` prints the site model as JSON.

Page rendering needs Chrome or Chromium (`CHROME_PATH` to override). `NODE_USE_ENV_PROXY=1` is only needed behind an HTTP proxy.

## Layout

- `src/model.ts`: the neutral site model every analyzer fills and every emitter reads
- `src/analyze/`: routes, tokens, Supabase detection
- `src/render.ts`: renders each route in headless Chrome and serialises the DOM
- `src/map/blocks.ts`: DOM to Gutenberg block markup
- `src/convert.ts`: the pipeline
- `src/emit/theme.ts`: block theme emitter
- `test/`: node:test suite with a Lovable-style fixture

## Visual QA

```bash
npx tsx src/cli.ts qa https://original.site https://wordpress.site -t out/<theme> -s 2 -o qa
```

Score = 40% content (original text found) + 40% layout (same size and position per section) + 20% first-screen pixel match. Writes `QA-REPORT.md` plus source, WordPress and diff screenshots per page. Exits with code 2 when any page scores below `--threshold` (default 0.9), so it can gate CI.
