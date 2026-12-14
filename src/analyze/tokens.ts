import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import postcss from "postcss";
import type { ColorToken, DesignTokens } from "../model.js";

const CSS_CANDIDATES = ["src/index.css", "src/globals.css", "src/App.css", "app/globals.css"];
const TW_CANDIDATES = ["tailwind.config.ts", "tailwind.config.js", "tailwind.config.cjs", "tailwind.config.mjs"];

const HSL_TRIPLET = /^-?\d+(\.\d+)?\s+-?\d+(\.\d+)?%\s+-?\d+(\.\d+)?%(\s*\/\s*[\d.]+%?)?$/;

/** shadcn stores colours as bare HSL triplets: "222.2 47.4% 11.2%". */
export function toCssColor(raw: string): string | undefined {
  const v = raw.trim();
  if (HSL_TRIPLET.test(v)) return `hsl(${v})`;
  if (/^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/i.test(v)) return v;
  return undefined;
}

const human = (slug: string) => slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function collectVars(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const root = postcss.parse(css);
  root.walkRules((rule) => {
    const sels = rule.selectors.map((s) => s.trim());
    if (!sels.includes(selector)) return;
    rule.walkDecls((d) => {
      if (d.prop.startsWith("--")) out.set(d.prop.slice(2), d.value);
    });
  });
  return out;
}

function colorsFrom(vars: Map<string, string>): ColorToken[] {
  const colors: ColorToken[] = [];
  for (const [slug, raw] of vars) {
    const value = toCssColor(raw);
    if (value) colors.push({ slug, name: human(slug), value });
  }
  return colors;
}

/** Light-weight extraction of fontFamily and container width from tailwind.config without executing it. */
export function parseTailwindConfig(src: string): Pick<DesignTokens, "fontFamilies" | "containerWidth"> {
  const fontFamilies: DesignTokens["fontFamilies"] = [];
  const ff = src.match(/fontFamily\s*:\s*\{([\s\S]*?)\}\s*,?/);
  if (ff) {
    const entry = /["']?([\w-]+)["']?\s*:\s*\[([^\]]*)\]/g;
    let m: RegExpExecArray | null;
    while ((m = entry.exec(ff[1]))) {
      const stack = m[2]
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^["'`]/.test(s))
        .map((s) => s.slice(1, -1).replace(/^["']|["']$/g, ""))
        .filter(Boolean);
      if (stack.length) {
        fontFamilies.push({
          slug: m[1],
          name: stack[0],
          fontFamily: stack.map((f) => (/\s/.test(f) ? `"${f}"` : f)).join(", "),
        });
      }
    }
  }
  const container = src.match(/container\s*:\s*\{[\s\S]*?screens\s*:\s*\{[\s\S]*?["']?2xl["']?\s*:\s*["']([^"']+)["']/);
  return { fontFamilies, containerWidth: container?.[1] };
}

/** Colour tokens from compiled CSS text (live-site mode, no source code). */
export function tokensFromCss(css: string): Pick<DesignTokens, "colors" | "darkColors" | "radius"> {
  const light = collectVars(css, ":root");
  return { colors: colorsFrom(light), darkColors: colorsFrom(collectVars(css, ".dark")), radius: light.get("radius") };
}

/** Font stacks used by the body and the max container width, read from compiled CSS. */
export function fontsFromCss(css: string): DesignTokens["fontFamilies"] {
  const out: DesignTokens["fontFamilies"] = [];
  const root = postcss.parse(css);
  root.walkRules((rule) => {
    if (!/\.font-(sans|display|serif|mono|heading|body)\b/.test(rule.selector)) return;
    const slug = rule.selector.match(/\.font-([\w-]+)/)![1];
    rule.walkDecls("font-family", (d) => {
      if (out.some((f) => f.slug === slug)) return;
      const first = d.value.split(",")[0].trim().replace(/^["']|["']$/g, "");
      out.push({ slug, name: first, fontFamily: d.value });
    });
  });
  return out;
}

export function analyzeTokens(root: string): { tokens: DesignTokens; warnings: string[] } {
  const warnings: string[] = [];
  const cssFile = CSS_CANDIDATES.map((f) => join(root, f)).find(existsSync);
  let colors: ColorToken[] = [];
  let darkColors: ColorToken[] = [];
  let radius: string | undefined;
  if (cssFile) {
    const css = readFileSync(cssFile, "utf8");
    const light = collectVars(css, ":root");
    colors = colorsFrom(light);
    darkColors = colorsFrom(collectVars(css, ".dark"));
    radius = light.get("radius");
  } else warnings.push("No global CSS file found; colour tokens not extracted.");

  const twFile = TW_CANDIDATES.map((f) => join(root, f)).find(existsSync);
  const tw = twFile ? parseTailwindConfig(readFileSync(twFile, "utf8")) : { fontFamilies: [] };
  if (!twFile) warnings.push("No tailwind.config found; font and container tokens not extracted.");

  return { tokens: { colors, darkColors, radius, ...tw }, warnings };
}
