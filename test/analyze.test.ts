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
    ["/blog/:slug", "BlogPost", "blog/:slug"],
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

test("resolves nested routes and skips app areas", async () => {
  const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "l2wp-nested-"));
  mkdirSync(join(dir, "src/pages/admin"), { recursive: true });
  writeFileSync(join(dir, "package.json"), "{}");
  writeFileSync(join(dir, "src/App.tsx"), `
    import Index from "./pages/Index.tsx";
    const Tools = lazy(() => import("./pages/Tools.tsx"));
    const Calc = lazy(() => import("./pages/Calc.tsx"));
    const AdminLayout = lazy(() => import("./pages/admin/AdminLayout.tsx"));
    const AdminHome = lazy(() => import("./pages/admin/AdminHome.tsx"));
    const AdminLeads = lazy(() => import("./pages/admin/AdminLeads.tsx"));
    export default () => (<Routes>
      <Route path="/" element={<Index />} />
      <Route path="/tools" element={<Tools />} />
      <Route path="/tools/late-joiner" element={<Calc />} />
      <Route path="/featured/bonitas" element={<Calc />} />
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<AdminHome />} />
        <Route path="leads" element={<AdminLeads />} />
        <Route path="leads/:id" element={<AdminLeads />} />
      </Route>
    </Routes>);`);
  for (const f of ["Index", "Tools", "Calc", "admin/AdminLayout", "admin/AdminHome", "admin/AdminLeads"]) writeFileSync(join(dir, `src/pages/${f}.tsx`), "export default () => null;");
  const m = analyzeProject(dir);
  assert.deepEqual(m.routes.map((r) => [r.path, r.appOnly]), [
    ["/", false], ["/tools", false], ["/tools/late-joiner", false], ["/featured/bonitas", false],
    ["/admin", true], ["/admin/leads", true], ["/admin/leads/:id", true],
  ]);
  const out = mkdtempSync(join(tmpdir(), "l2wp-out-"));
  const t = emitTheme(m, out);
  const pages = JSON.parse(readFileSync(join(t, "content/pages.json"), "utf8")).pages;
  assert.deepEqual(pages.map((p: { slug: string }) => p.slug), ["", "tools", "featured/bonitas", "tools/late-joiner"]);
});
