import type { SiteModel } from "./model.js";

export function buildReport(model: SiteModel, themeDir: string): string {
  const pages = model.routes.filter((r) => !r.dynamic && !r.notFound && !r.appOnly);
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
        `| \`${r.path}\` | ${r.component} | ${r.appOnly ? "skipped (app area)" : r.notFound ? "404 template" : r.dynamic ? "CPT template (todo)" : `page /${r.wpSlug}`} | ${r.file ?? "unresolved"} |`,
    ),
    "",
    "## Warnings",
    "",
    ...(model.warnings.length ? model.warnings.map((w) => `- ${w}`) : ["- None"]),
    "",
  ];
  return lines.join("\n");
}
