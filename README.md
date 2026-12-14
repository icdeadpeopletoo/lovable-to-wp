# lovable-to-wp

Converts a Lovable project (React + Vite + Tailwind + shadcn, exported to GitHub) into a native WordPress block theme.

## Status: MVP step 1

| Stage | State |
| --- | --- |
| Ingest (local folder or git URL) | Done |
| Analyze routes (React Router, lazy and `@/` imports) | Done |
| Analyze design tokens (shadcn CSS variables, Tailwind fonts and container) | Done |
| Detect Supabase usage (tables, auth, functions, storage) | Done |
| Emit block theme (theme.json v3, templates, parts, tokens.css) and page import script | Done (pages are placeholders) |
| Render routes and map sections to blocks | Next |
| Interactive islands, forms, SEO, assets | Planned |
| Visual-diff QA loop | Planned |

## Usage

```bash
npm install
npm run dev -- convert <path-or-git-url> -o out
# then on a WordPress site:
#   copy out/<theme> to wp-content/themes/, activate it
#   wp eval-file wp-content/themes/<theme>/content/import.php
```

`npm run dev -- analyze <source>` prints the site model as JSON.

## Layout

- `src/model.ts`: the neutral site model every analyzer fills and every emitter reads
- `src/analyze/`: routes, tokens, Supabase detection
- `src/emit/theme.ts`: block theme emitter
- `test/`: node:test suite with a Lovable-style fixture
