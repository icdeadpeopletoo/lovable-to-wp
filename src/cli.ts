#!/usr/bin/env node
import { Command } from "commander";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ingest } from "./ingest.js";
import { analyzeProject } from "./analyze/index.js";
import { convert } from "./convert.js";
import { buildReport } from "./report.js";
import { runQa, qaReport } from "./qa.js";
import { readFileSync, existsSync } from "node:fs";

const program = new Command();
program.name("l2wp").description("Convert a Lovable project into a WordPress block theme").version("0.2.0");

program
  .command("analyze")
  .argument("<source>", "local folder or git URL of the Lovable project")
  .description("print the site model as JSON")
  .action((source: string) => {
    process.stdout.write(JSON.stringify(analyzeProject(ingest(source)), null, 2) + "\n");
  });

program
  .command("convert")
  .argument("[source]", "local folder or git URL of the Lovable project (optional with --url)")
  .option("-u, --url <url>", "published site URL to render pages from (needed for page content)")
  .option("-o, --out <dir>", "output directory", "out")
  .option("-n, --name <name>", "theme name (defaults to the site title)")
  .option("--max-pages <n>", "limit pages taken from the sitemap in live-only mode", (v) => parseInt(v, 10))
  .option("-c, --concurrency <n>", "pages rendered in parallel", (v) => parseInt(v, 10), 4)
  .description("generate a block theme, page content and a conversion report")
  .action(async (source: string | undefined, opts: { url?: string; out: string; name?: string; maxPages?: number; concurrency: number }) => {
    const r = await convert({ source, ...opts, out: resolve(opts.out) });
    const report = buildReport(r.model, r.themeDir, r.pages, r.seconds);
    writeFileSync(join(r.themeDir, "CONVERSION-REPORT.md"), report);
    console.log(report);
  });

program
  .command("qa")
  .argument("<original-url>", "the Lovable site")
  .argument("<wordpress-url>", "the converted WordPress site")
  .option("-t, --theme <dir>", "converted theme folder; QA covers its pages plus a sample of each post type")
  .option("-p, --paths <paths...>", "paths to check (default: /)")
  .option("-s, --sample <n>", "items per post type to check", (v) => parseInt(v, 10), 3)
  .option("--threshold <n>", "pass mark, 0-100", (v) => parseInt(v, 10), 90)
  .option("-o, --out <dir>", "folder for screenshots, diffs and QA-REPORT.md", "qa")
  .description("score each converted page against the original: content, layout and first-screen match")
  .action(async (orig: string, wp: string, opts: { theme?: string; paths?: string[]; sample: number; threshold: number; out: string }) => {
    let paths = opts.paths ?? [];
    if (opts.theme) {
      const manifest = join(opts.theme, "content/pages.json");
      if (!existsSync(manifest)) throw new Error(`No content/pages.json in ${opts.theme}`);
      const m = JSON.parse(readFileSync(manifest, "utf8"));
      paths = [...m.pages.map((p: { path: string }) => p.path), ...(m.collections ?? []).flatMap((c: { items: { path: string }[] }) => c.items.slice(0, opts.sample).map((i) => i.path))];
    }
    if (!paths.length) paths = ["/"];
    const results = await runQa(orig, wp, paths, { outDir: resolve(opts.out), targetPath: (p) => (p.endsWith("/") ? p : p + "/") });
    const report = qaReport(results, opts.threshold / 100);
    writeFileSync(join(resolve(opts.out), "QA-REPORT.md"), report);
    console.log(report);
    if (results.some((r) => r.error || r.score * 100 < opts.threshold)) process.exitCode = 2;
  });

program.parseAsync();
