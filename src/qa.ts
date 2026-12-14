import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import type { Browser, Page } from "playwright-core";
import { launchBrowser } from "./render.js";

/**
 * Visual QA: compares each page of the original Lovable site with the converted WordPress page.
 *
 * Three measures per page and viewport, because raw pixel diffs punish a 1px shift at the top
 * as if the whole page were wrong:
 * - content: share of the original's text blocks that exist on the WordPress page
 * - layout:  share of matched elements with the same size and position relative to their section
 * - visual:  pixel similarity of the first screen (what a visitor sees first)
 */

export interface Viewport {
  name: string;
  width: number;
  height: number;
}

export const VIEWPORTS: Viewport[] = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

interface Box {
  key: string;
  tag: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface QaScore {
  path: string;
  viewport: string;
  content: number;
  layout: number;
  visual: number;
  score: number;
  heightSource: number;
  heightTarget: number;
  missing: string[];
  error?: string;
}

const NORMALISE_CSS = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}
#wpadminbar{display:none!important} html{margin-top:0!important}`;

/** Runs in the page: hide floating widgets (chat bubbles, cookie bars) and collect text boxes. */
function collectBoxes(): { boxes: Box[]; height: number } {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
    const cs = getComputedStyle(el);
    if (cs.position === "fixed" && el.getBoundingClientRect().top > 120) el.style.setProperty("display", "none", "important");
  }
  const SEL = "h1,h2,h3,h4,h5,h6,p,li,a,button,summary,label,th,td,img";
  const boxes: Box[] = [];
  const seen = new Map<string, number>();
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(SEL))) {
    const cs = getComputedStyle(el);
    // display:contents elements (converted button links) have no box of their own: use the wrapper's.
    const r = (cs.display === "contents" && el.parentElement ? el.parentElement : el).getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    let text = el.tagName === "IMG" ? (el as HTMLImageElement).alt || (el as HTMLImageElement).src.split("/").pop() || "" : el.innerText;
    text = (text || "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!text) continue;
    // Match on normalised text, not tag: a converted page may use <summary> for a <button>, <div> for <li>.
    const norm = text.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\p{L}\p{N}' ]/gu, "");
    if (!norm) continue;
    const base = `${el.tagName === "IMG" ? "img" : "text"}|${norm}`;
    // One entry per distinct text: wrappers repeating their child's text (li > a) count once.
    if (seen.has(base)) continue;
    seen.set(base, 1);
    boxes.push({ key: base, tag: el.tagName.toLowerCase(), x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height });
  }
  return { boxes, height: document.documentElement.scrollHeight };
}

async function capture(page: Page, url: string) {
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
  await page.addStyleTag({ content: NORMALISE_CSS });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const data = await page.evaluate(collectBoxes);
  const shot = await page.screenshot({ fullPage: false });
  return { ...data, shot };
}

/** Layout: compare size, x, and y relative to the nearest preceding matched heading (absorbs drift). */
export function compareBoxes(source: Box[], target: Box[], tolerance = 6) {
  const t = new Map(target.map((b) => [b.key, b]));
  const matched = source.filter((b) => t.has(b.key));
  const missing = source.filter((b) => !t.has(b.key) && b.tag !== "img").map((b) => b.key.slice(b.key.indexOf("|") + 1));
  let anchorS = 0;
  let anchorT = 0;
  let good = 0;
  for (const s of matched) {
    const g = t.get(s.key)!;
    const ok =
      Math.abs(s.x - g.x) <= tolerance &&
      Math.abs(s.w - g.w) <= tolerance &&
      Math.abs(s.h - g.h) <= tolerance &&
      Math.abs(s.y - anchorS - (g.y - anchorT)) <= tolerance * 4;
    if (ok) good++;
    if (/^h[1-6]$/.test(s.tag)) {
      anchorS = s.y;
      anchorT = g.y;
    }
  }
  const textual = source.filter((b) => b.tag !== "img");
  return {
    content: textual.length ? (textual.length - missing.length) / textual.length : 1,
    layout: matched.length ? good / matched.length : 0,
    missing,
  };
}

export function pixelSimilarity(a: Buffer, b: Buffer, diffPath?: string): number {
  const A = PNG.sync.read(a);
  const B = PNG.sync.read(b);
  const width = Math.min(A.width, B.width);
  const height = Math.min(A.height, B.height);
  const crop = (img: PNG) => {
    if (img.width === width && img.height === height) return img.data;
    const out = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) img.data.copy(out, y * width * 4, y * img.width * 4, y * img.width * 4 + width * 4);
    return out;
  };
  const diff = new PNG({ width, height });
  const bad = pixelmatch(crop(A), crop(B), diff.data, width, height, { threshold: 0.15 });
  if (diffPath) writeFileSync(diffPath, PNG.sync.write(diff));
  return 1 - bad / (width * height);
}

export async function runQa(
  sourceBase: string,
  targetBase: string,
  paths: string[],
  opts: { outDir: string; viewports?: Viewport[]; concurrency?: number; targetPath?: (p: string) => string } = { outDir: "qa" },
): Promise<QaScore[]> {
  mkdirSync(opts.outDir, { recursive: true });
  const browser: Browser = await launchBrowser();
  const results: QaScore[] = [];
  const jobs = paths.flatMap((p) => (opts.viewports ?? VIEWPORTS).map((v) => ({ p, v })));
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { p, v } = job;
      const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, reducedMotion: "reduce" });
      await ctx.addInitScript("globalThis.__name = (f) => f;");
      const page = await ctx.newPage();
      const slug = (p.replace(/^\/|\/$/g, "").replace(/\//g, "--") || "home") + `-${v.name}`;
      try {
        const s = await capture(page, new URL(p, sourceBase).href);
        const tPath = opts.targetPath ? opts.targetPath(p) : p;
        const g = await capture(page, new URL(tPath, targetBase).href);
        writeFileSync(join(opts.outDir, `${slug}-source.png`), s.shot);
        writeFileSync(join(opts.outDir, `${slug}-wordpress.png`), g.shot);
        const { content, layout, missing } = compareBoxes(s.boxes, g.boxes);
        const visual = pixelSimilarity(s.shot, g.shot, join(opts.outDir, `${slug}-diff.png`));
        const score = 0.4 * content + 0.4 * layout + 0.2 * visual;
        results.push({ path: p, viewport: v.name, content, layout, visual, score, heightSource: s.height, heightTarget: g.height, missing: missing.slice(0, 5) });
      } catch (e) {
        results.push({ path: p, viewport: v.name, content: 0, layout: 0, visual: 0, score: 0, heightSource: 0, heightTarget: 0, missing: [], error: (e as Error).message.split("\n")[0] });
      }
      await ctx.close();
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 3 }, worker));
  await browser.close();
  return results.sort((a, b) => a.score - b.score);
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

export function qaReport(results: QaScore[], threshold = 0.9): string {
  const ok = results.filter((r) => !r.error);
  const avg = (f: (r: QaScore) => number) => (ok.length ? ok.reduce((s, r) => s + f(r), 0) / ok.length : 0);
  const below = ok.filter((r) => r.score < threshold);
  const lines = [
    "# Visual QA report",
    "",
    `Overall score ${pct(avg((r) => r.score))} across ${ok.length} page views (content ${pct(avg((r) => r.content))}, layout ${pct(avg((r) => r.layout))}, first screen ${pct(avg((r) => r.visual))}). ${below.length} below the ${pct(threshold)} threshold.`,
    "",
    "Score = 40% content (original text found) + 40% layout (same size and position per section) + 20% first-screen pixel match. Floating widgets are hidden on both sides.",
    "",
    "| Page | Viewport | Score | Content | Layout | First screen | Height (orig / WP) | Missing text (sample) |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...results.map((r) =>
      r.error
        ? `| \`${r.path}\` | ${r.viewport} | error | | | | | ${r.error.replace(/\|/g, "/")} |`
        : `| \`${r.path}\` | ${r.viewport} | ${r.score < threshold ? "**" + pct(r.score) + "**" : pct(r.score)} | ${pct(r.content)} | ${pct(r.layout)} | ${pct(r.visual)} | ${r.heightSource} / ${r.heightTarget} | ${r.missing.map((m) => m.replace(/\|/g, "/").slice(0, 40)).join("; ")} |`,
    ),
    "",
  ];
  return lines.join("\n");
}
