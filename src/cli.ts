#!/usr/bin/env node
import { Command } from "commander";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ingest } from "./ingest.js";
import { analyzeProject } from "./analyze/index.js";
import { emitTheme } from "./emit/theme.js";
import { buildReport } from "./report.js";

const program = new Command();
program.name("l2wp").description("Convert a Lovable project into a WordPress block theme").version("0.1.0");

program
  .command("analyze")
  .argument("<source>", "local folder or git URL of the Lovable project")
  .description("print the site model as JSON")
  .action((source: string) => {
    const model = analyzeProject(ingest(source));
    process.stdout.write(JSON.stringify(model, null, 2) + "\n");
  });

program
  .command("convert")
  .argument("<source>", "local folder or git URL of the Lovable project")
  .option("-o, --out <dir>", "output directory", "out")
  .option("-n, --name <name>", "theme name (defaults to the site title)")
  .description("generate a block theme, page content and a conversion report")
  .action((source: string, opts: { out: string; name?: string }) => {
    const started = Date.now();
    const model = analyzeProject(ingest(source), { name: opts.name });
    const themeDir = emitTheme(model, resolve(opts.out));
    const report = buildReport(model, themeDir);
    writeFileSync(join(themeDir, "CONVERSION-REPORT.md"), report);
    console.log(report);
    console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s → ${themeDir}`);
  });

program.parseAsync();
