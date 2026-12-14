import { analyzeProject } from "./analyze/index.js";
import { analyzeLive, fetchText, absolutiseCssUrls } from "./analyze/live.js";
import { ingest } from "./ingest.js";
import { emitTheme, type RenderedContent } from "./emit/theme.js";
import { renderRoutes } from "./render.js";
import { BlockMapper, BLOCK_RESET_CSS, type MapStats } from "./map/blocks.js";
import type { SiteModel } from "./model.js";

export interface ConvertOptions {
  source?: string;
  url?: string;
  out: string;
  name?: string;
  maxPages?: number;
  concurrency?: number;
}

export interface PageResult {
  path: string;
  status: number;
  stats: MapStats;
}

export interface ConvertResult {
  model: SiteModel;
  themeDir: string;
  pages: PageResult[];
  seconds: number;
}

async function loadCss(baseUrl: string): Promise<string> {
  const html = (await fetchText(baseUrl)) ?? "";
  const hrefs = [...html.matchAll(/<link[^>]+rel=["']?stylesheet["']?[^>]*>/g)]
    .map((m) => m[0].match(/href=["']?([^"'\s>]+)/)?.[1])
    .filter((h): h is string => !!h)
    .map((h) => new URL(h, baseUrl).href)
    .filter((h) => new URL(h).origin === new URL(baseUrl).origin);
  const parts = await Promise.all(hrefs.map(async (h) => absolutiseCssUrls((await fetchText(h)) ?? "", h)));
  return parts.join("\n");
}

/** Internal links must point at the WordPress site, not the old Lovable domain. */
export function localiseLinks(markup: string, siteUrl: string): string {
  const host = new URL(siteUrl).hostname.replace(/^www\./, "").replace(/\./g, "\\.");
  return markup.replace(new RegExp(`href="https?://(?:www\\.)?${host}(/[^"]*)?"`, "g"), (_m, path) => `href="${path || "/"}"`);
}

export async function convert(opts: ConvertOptions): Promise<ConvertResult> {
  const started = Date.now();
  if (!opts.source && !opts.url) throw new Error("Give a source folder/git URL, a live --url, or both.");
  const css = opts.url ? await loadCss(opts.url) : "";
  const model = opts.source
    ? analyzeProject(ingest(opts.source), { name: opts.name })
    : await analyzeLive(opts.url!, { name: opts.name, maxPages: opts.maxPages, cssText: css });

  let content: RenderedContent | undefined;
  const pages: PageResult[] = [];
  if (opts.url) {
    const paths = model.routes.filter((r) => !r.dynamic && !r.notFound && !r.appOnly).map((r) => r.path);
    console.error(`Rendering ${paths.length} pages...`);
    const rendered = await renderRoutes(opts.url, paths, { concurrency: opts.concurrency });
    content = { bodies: new Map(), seo: new Map(), appCss: css || undefined, sourceUrl: opts.url };
    const generatedCss = new Map<string, string>();
    for (const r of rendered) {
      const mapper = new BlockMapper(generatedCss);
      if (r.main.length) content.bodies.set(r.path, localiseLinks(mapper.map(r.main), opts.url));
      content.seo.set(r.path, { title: r.meta.title, description: r.meta.description, og: r.meta.og, jsonLd: r.meta.jsonLd });
      pages.push({ path: r.path, status: r.status, stats: mapper.stats });
      if (r.status === 0 || r.status >= 400) model.warnings.push(`Rendering ${r.path} failed (status ${r.status}); a placeholder page was used.`);
      // Use the home page's header and footer as the site-wide template parts.
      if (r.path === "/") {
        if (r.header) content.headerPart = localiseLinks(new BlockMapper(generatedCss).map([r.header]), opts.url);
        if (r.footer) content.footerPart = localiseLinks(new BlockMapper(generatedCss).map([r.footer]), opts.url);
      }
      // Prefer the real page title for the WordPress page name.
      const route = model.routes.find((x) => x.path === r.path);
      const h1 = r.meta.title.split(/\s[|–-]\s/)[0]?.trim();
      if (route && h1 && r.path !== "/") route.title = h1;
    }
    content.blocksCss = BLOCK_RESET_CSS + "\n/* Generated from inline styles and button display classes. */\n" + [...generatedCss.values()].join("\n") + "\n";
  }
  const themeDir = emitTheme(model, opts.out, content);
  return { model, themeDir, pages, seconds: (Date.now() - started) / 1000 };
}
