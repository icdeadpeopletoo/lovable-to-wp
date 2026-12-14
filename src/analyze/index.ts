import { readFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import type { SiteModel } from "../model.js";
import { analyzeRoutes } from "./routes.js";
import { analyzeTokens } from "./tokens.js";
import { analyzeSupabase } from "./supabase.js";

export const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "lovable-site";

function projectName(root: string): string {
  const html = join(root, "index.html");
  if (existsSync(html)) {
    const title = readFileSync(html, "utf8").match(/<title>([^<]+)<\/title>/i)?.[1]?.trim();
    if (title) return title;
  }
  const pkg = join(root, "package.json");
  if (existsSync(pkg)) {
    const name = JSON.parse(readFileSync(pkg, "utf8")).name;
    if (name && name !== "vite_react_shadcn_ts") return name;
  }
  return basename(root);
}

export function analyzeProject(root: string, opts: { name?: string } = {}): SiteModel {
  const name = opts.name ?? projectName(root);
  const r = analyzeRoutes(root);
  const t = analyzeTokens(root);
  const supabase = analyzeSupabase(root);
  const warnings = [...r.warnings, ...t.warnings];
  if (supabase.auth) warnings.push("Supabase Auth detected: login flows are phase 2 and are not converted yet.");
  if (supabase.tables.length) warnings.push(`Supabase tables read or written: ${supabase.tables.join(", ")}. Forms map to WordPress in the MVP; live data is phase 2.`);
  const app = r.routes.filter((x) => x.appOnly);
  if (app.length) warnings.push(`${app.length} logged-in app routes (e.g. ${app[0].path}) are skipped; admin and dashboard areas are phase 2.`);
  for (const route of r.routes.filter((x) => x.dynamic && !x.appOnly)) warnings.push(`Dynamic route ${route.path} needs a custom post type template (not generated yet).`);
  return { name, slug: slugify(name), sourceDir: root, routes: r.routes, tokens: t.tokens, supabase, warnings };
}
