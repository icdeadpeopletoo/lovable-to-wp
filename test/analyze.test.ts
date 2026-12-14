import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeProject } from "../src/analyze/index.ts";
import { emitTheme } from "../src/emit/theme.ts";

const fixture = join(import.meta.dirname, "fixtures/lovable-basic");

test("finds routes including lazy and alias imports", () => {
  const m = analyzeProject(fixture);
  assert.equal(m.name, "Acme Solar");
  assert.deepEqual(m.routes.map((r) => [r.path, r.component, r.wpSlug]), [
    ["/", "Index", ""],
    ["/about-us", "About", "about-us"],
    ["/contact", "Contact", "contact"],
    ["/blog/:slug", "BlogPost", "blog-:slug"],
    ["*", "NotFound", "404"],
  ]);
  assert.ok(m.routes.every((r) => r.file), "all route sources resolved");
  assert.equal(m.routes.find((r) => r.path === "/about-us")?.title, "About Us");
});

test("extracts shadcn colour tokens, fonts and container width", () => {
  const { tokens } = analyzeProject(fixture);
  assert.deepEqual(tokens.colors.find((c) => c.slug === "primary"), { slug: "primary", name: "Primary", value: "hsl(142 76% 36%)" });
  assert.equal(tokens.darkColors.length, 2);
  assert.equal(tokens.radius, "0.75rem");
  assert.equal(tokens.containerWidth, "1400px");
  assert.deepEqual(tokens.fontFamilies.map((f) => f.fontFamily), ["Inter, system-ui, sans-serif", '"Playfair Display", serif']);
});

test("detects Supabase tables", () => {
  const { supabase } = analyzeProject(fixture);
  assert.equal(supabase.used, true);
  assert.deepEqual(supabase.tables, ["leads"]);
});

test("emits a valid block theme", () => {
  const out = mkdtempSync(join(tmpdir(), "l2wp-"));
  const dir = emitTheme(analyzeProject(fixture), out);
  for (const f of ["style.css", "theme.json", "functions.php", "parts/header.html", "templates/page.html", "templates/404.html", "content/import.php"]) {
    assert.ok(existsSync(join(dir, f)), f);
  }
  const theme = JSON.parse(readFileSync(join(dir, "theme.json"), "utf8"));
  assert.equal(theme.version, 3);
  assert.equal(theme.settings.layout.wideSize, "1400px");
  assert.equal(theme.styles.elements.button.color.background, "var(--wp--preset--color--primary)");
  const pages = JSON.parse(readFileSync(join(dir, "content/pages.json"), "utf8")).pages;
  assert.deepEqual(pages.map((p: { slug: string }) => p.slug), ["", "about-us", "contact"]);
  assert.match(readFileSync(join(dir, "assets/tokens.css"), "utf8"), /--primary: 142 76% 36%;/);
});
