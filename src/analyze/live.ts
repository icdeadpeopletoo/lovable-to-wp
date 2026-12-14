import type { Route, SiteModel } from "../model.js";
import { tokensFromCss, fontsFromCss } from "./tokens.js";
import { slugFromPath, titleFrom, isAppArea } from "./routes.js";
import { slugify } from "./index.js";

const UA = "lovable-to-wp/0.1 (+site converter)";

export async function fetchText(url: string): Promise<string | undefined> {
  try {
    const res = await fetch(url, { headers: { "user-agent": UA }, redirect: "follow" });
    return res.ok ? await res.text() : undefined;
  } catch {
    return undefined;
  }
}

/** Read <loc> entries from sitemap.xml (following one level of sitemap index). */
export async function sitemapPaths(base: string): Promise<string[]> {
  const origin = new URL(base).origin;
  const locs = async (url: string) => [...((await fetchText(url)) ?? "").matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
  let urls = await locs(new URL("/sitemap.xml", base).href);
  const nested = urls.filter((u) => u.endsWith(".xml"));
  if (nested.length) urls = [...urls.filter((u) => !u.endsWith(".xml")), ...(await Promise.all(nested.map(locs))).flat()];
  const paths = new Set<string>();
  for (const u of urls) {
    try {
      const parsed = new URL(u);
      // Accept the bare and www hosts as the same site.
      if (parsed.hostname.replace(/^www\./, "") !== new URL(origin).hostname.replace(/^www\./, "")) continue;
      paths.add(parsed.pathname.replace(/(.)\/$/, "$1"));
    } catch {
      /* ignore malformed */
    }
  }
  return [...paths];
}

/** Post type keys WordPress reserves or that clash with core query vars. */
const RESERVED = new Set(["post", "page", "attachment", "revision", "nav_menu_item", "action", "author", "order", "theme", "type", "name", "year", "s", "p", "m", "w", "cat", "tag", "feed"]);

export function collectionKey(prefix: string): string {
  const key = prefix.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 20);
  return RESERVED.has(key) ? `l2wp_${key}`.slice(0, 20) : key;
}

/**
 * Paths that share a first segment with three or more children (/guides/a, /guides/b, ...)
 * are a collection: Lovable rendered them from one dynamic route and data. They become a post type.
 */
export function groupCollections(routes: Route[], min = 3): string[] {
  const counts = new Map<string, number>();
  for (const r of routes) {
    const parts = r.path.split("/").filter(Boolean);
    if (parts.length === 2 && !r.appOnly) counts.set(parts[0], (counts.get(parts[0]) ?? 0) + 1);
  }
  const prefixes = [...counts].filter(([, n]) => n >= min).map(([p]) => p);
  for (const r of routes) {
    const parts = r.path.split("/").filter(Boolean);
    if (parts.length === 2 && prefixes.includes(parts[0]) && !r.appOnly) {
      r.collection = parts[0];
      r.wpSlug = parts[1];
    }
  }
  return prefixes;
}

/** Absolute-ise url(...) references so the stylesheet works from the theme folder. */
export function absolutiseCssUrls(css: string, cssUrl: string): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, ref) => {
    if (/^(data:|https?:|#)/.test(ref)) return m;
    return `url(${q}${new URL(ref, cssUrl).href}${q})`;
  });
}

/**
 * Build a site model from a published site when the source code is not available:
 * routes from the sitemap (plus the home page), tokens from the compiled CSS.
 */
export async function analyzeLive(baseUrl: string, opts: { name?: string; maxPages?: number; cssText?: string } = {}): Promise<SiteModel> {
  const warnings: string[] = [];
  let paths = await sitemapPaths(baseUrl);
  if (!paths.length) warnings.push("No sitemap.xml found; only the home page was converted.");
  if (!paths.includes("/")) paths.unshift("/");
  const css = opts.cssText ?? "";
  const tokens = { ...tokensFromCss(css), fontFamilies: fontsFromCss(css), containerWidth: "1400px" };
  const routes: Route[] = [];
  for (const path of paths) {
    const appOnly = isAppArea(path);
    routes.push({ path, component: "", wpSlug: slugFromPath(path), title: titleFrom(path, path), dynamic: false, notFound: false, appOnly });
  }
  groupCollections(routes);
  const max = opts.maxPages ?? Infinity;
  if (routes.length > max) {
    warnings.push(`Sitemap lists ${routes.length} URLs; converted the first ${max} (use --max-pages to change).`);
    routes.splice(max);
  }
  const html = (await fetchText(baseUrl)) ?? "";
  // Page titles are SEO copy ("Compare quotes in 60s"); the brand is og:site_name or the domain.
  const siteName = html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i)?.[1]?.trim();
  const name = opts.name ?? siteName ?? new URL(baseUrl).hostname.replace(/^www\./, "");
  return {
    name,
    slug: slugify(name),
    sourceDir: baseUrl,
    routes,
    tokens,
    supabase: { used: false, tables: [], auth: false, functions: [], storage: false },
    warnings,
  };
}
