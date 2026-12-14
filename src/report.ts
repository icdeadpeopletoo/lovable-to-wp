import type { SiteModel } from "./model.js";
import type { PageResult } from "./convert.js";

export function buildReport(model: SiteModel, themeDir: string, rendered: PageResult[] = [], seconds?: number): string {
  const pages = model.routes.filter((r) => !r.dynamic && !r.notFound && !r.appOnly && !r.collection);
  const items = model.routes.filter((r) => r.collection);
  const collections = [...new Set(items.map((r) => r.collection))];
  const lines = [
    `# Conversion report: ${model.name}`,
    "",
    `Theme folder: \`${themeDir}\``,
    "",
    "## Summary",
    "",
    "| Item | Count |",
    "| --- | --- |",
    `| Routes found | ${model.routes.length} |`,
    `| Pages created | ${pages.length} |`,
    `| Post types (collections) | ${collections.length ? collections.map((c) => `${c} (${items.filter((r) => r.collection === c).length})`).join(", ") : "none"} |`,
    `| Dynamic routes (need CPT templates) | ${model.routes.filter((r) => r.dynamic && !r.appOnly).length} |`,
    `| App routes skipped (phase 2) | ${model.routes.filter((r) => r.appOnly).length} |`,
    `| Colour tokens | ${model.tokens.colors.length} (dark mode: ${model.tokens.darkColors.length}) |`,
    `| Font families | ${model.tokens.fontFamilies.length} |`,
    `| Supabase | ${model.supabase.used ? `yes (tables: ${model.supabase.tables.join(", ") || "none"}; auth: ${model.supabase.auth ? "yes" : "no"})` : "not used"} |`,
    "",
    "## Routes",
    "",
    "| Path | Component | WordPress | Source |",
    "| --- | --- | --- | --- |",
    ...model.routes.map(
      (r) =>
        `| \`${r.path}\` | ${r.component} | ${r.collection ? `post type ${r.collection}` : r.appOnly ? "skipped (app area)" : r.notFound ? "404 template" : r.dynamic ? "CPT template (todo)" : `page /${r.wpSlug}`} | ${r.file ?? "unresolved"} |`,
    ),
    "",
    ...(rendered.length
      ? [
          "## Page conversion",
          "",
          "Blocks are editable core blocks; HTML fallbacks keep the original markup but are edited as code (forms, widgets, tables, icons).",
          "",
          "| Page | HTTP | Blocks | HTML fallbacks | Editable share | Main fallback reasons |",
          "| --- | --- | --- | --- | --- | --- |",
          ...rendered.map((p) => {
            const share = p.stats.blocks ? Math.round(((p.stats.blocks - p.stats.htmlFallbacks) / p.stats.blocks) * 100) : 0;
            const reasons = Object.entries(p.stats.fallbackReasons).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(", ");
            return `| \`${p.path}\` | ${p.status} | ${p.stats.blocks} | ${p.stats.htmlFallbacks} | ${share}% | ${reasons || "none"} |`;
          }),
          "",
        ]
      : []),
    ...(seconds !== undefined ? [`Converted in ${seconds.toFixed(1)} s.`, ""] : []),
    "## Warnings",
    "",
    ...(model.warnings.length ? model.warnings.map((w) => `- ${w}`) : ["- None"]),
    "",
  ];
  return lines.join("\n");
}
