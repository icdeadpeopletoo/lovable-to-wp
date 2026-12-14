#!/usr/bin/env node
import { Command } from "commander";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ingest } from "./ingest.js";
import { analyzeProject } from "./analyze/index.js";
import { convert } from "./convert.js";
import { buildReport } from "./report.js";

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

program.parseAsync();
