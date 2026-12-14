import { readFileSync, existsSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { parse } from "@babel/parser";
import _traverse from "@babel/traverse";
import type { Route } from "../model.js";

// @babel/traverse ships CJS; under NodeNext the default export is nested.
const traverse = ((_traverse as unknown as { default?: typeof _traverse }).default ?? _traverse);

const ROUTER_CANDIDATES = ["src/App.tsx", "src/App.jsx", "src/main.tsx", "src/routes.tsx", "src/router.tsx"];
const EXTS = [".tsx", ".jsx", ".ts", ".js", "/index.tsx", "/index.jsx"];

export function parseSource(code: string) {
  return parse(code, { sourceType: "module", plugins: ["typescript", "jsx"] });
}

/** Resolve "./pages/Index" or "@/pages/Index" from a file to a real path. */
export function resolveImport(root: string, fromFile: string, spec: string): string | undefined {
  let base: string;
  if (spec.startsWith("@/")) base = join(root, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = join(dirname(fromFile), spec);
  else return undefined;
  if (existsSync(base) && !base.endsWith("/")) {
    for (const e of EXTS) if (existsSync(base + e)) return base + e;
    return base;
  }
  for (const e of EXTS) if (existsSync(base + e)) return base + e;
  return undefined;
}

export function slugFromPath(path: string): string {
  return path.replace(/^\/+|\/+$/g, "").toLowerCase();
}

const APP_AREA = /^\/(admin|dashboard|account|login|signin|sign-in|signup|sign-up|register|auth|settings|profile|portal)(\/|$)/i;
export const isAppArea = (path: string) => APP_AREA.test(path);

export function titleFrom(path: string, component: string): string {
  if (path === "/") return "Home";
  const last = path.replace(/\/+$/, "").split("/").filter((s) => s && !s.startsWith(":")).pop();
  const raw = last ?? component;
  return raw
    .replace(/[-_]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Find React Router routes declared as <Route path element={<X/>}/> or route objects { path, element }. */
export function analyzeRoutes(root: string): { routes: Route[]; warnings: string[] } {
  const warnings: string[] = [];
  const file = ROUTER_CANDIDATES.map((f) => join(root, f)).find((f) => existsSync(f));
  if (!file) return { routes: [], warnings: ["No router file found (looked for src/App.tsx and similar)."] };

  const ast = parseSource(readFileSync(file, "utf8"));
  const imports = new Map<string, string>(); // local name -> module spec

  traverse(ast, {
    ImportDeclaration(p) {
      for (const s of p.node.specifiers) {
        if (s.type === "ImportDefaultSpecifier" || s.type === "ImportSpecifier") imports.set(s.local.name, p.node.source.value);
      }
    },
    // const About = lazy(() => import("./pages/About"))
    VariableDeclarator(p) {
      const id = p.node.id;
      const init = p.node.init;
      if (id.type !== "Identifier" || !init || init.type !== "CallExpression") return;
      const arg = init.arguments[0];
      if (!arg || (arg.type !== "ArrowFunctionExpression" && arg.type !== "FunctionExpression")) return;
      const body: any = arg.body;
      // Babel 7 parses import("x") as CallExpression(callee: Import); newer versions as ImportExpression.
      const spec =
        body.type === "ImportExpression" ? body.source :
        body.type === "CallExpression" && body.callee.type === "Import" ? body.arguments[0] : undefined;
      if (spec?.type === "StringLiteral") imports.set(id.name, spec.value);
    },
  });

  const found: { path: string; component: string }[] = [];
  const elementName = (node: any): string | undefined => {
    if (!node) return undefined;
    if (node.type === "JSXExpressionContainer") node = node.expression;
    if (node.type === "JSXElement") {
      const n = node.openingElement.name;
      if (n.type === "JSXIdentifier") {
        // Unwrap common wrappers like <Layout><Page/></Layout> or <ProtectedRoute><Page/></ProtectedRoute>
        const child = node.children.find((c: any) => c.type === "JSXElement");
        if (child && !imports.has(n.name) && imports.has(elementName(child) ?? "")) return elementName(child);
        if (child && /Route|Layout|Guard|Protected|Auth/.test(n.name)) return elementName(child) ?? n.name;
        return n.name;
      }
    }
    return undefined;
  };

  traverse(ast, {
    JSXOpeningElement(p) {
      const n = p.node.name;
      if (n.type !== "JSXIdentifier" || n.name !== "Route") return;
      let path: string | undefined;
      let component: string | undefined;
      let index = false;
      for (const a of p.node.attributes) {
        if (a.type !== "JSXAttribute" || a.name.type !== "JSXIdentifier") continue;
        if (a.name.name === "path" && a.value?.type === "StringLiteral") path = a.value.value;
        if (a.name.name === "index") index = true;
        if (a.name.name === "element") component = elementName(a.value);
      }
      // Nested routes (<Route path="/admin"><Route path="leads"/></Route>) are relative to their parents.
      const parents: string[] = [];
      let cur: any = p.parentPath?.parentPath;
      while (cur) {
        const el = cur.node;
        if (el?.type === "JSXElement" && el.openingElement.name.type === "JSXIdentifier" && el.openingElement.name.name === "Route") {
          const pp = el.openingElement.attributes.find((a: any) => a.type === "JSXAttribute" && a.name.name === "path");
          if (pp?.value?.type === "StringLiteral") parents.unshift(pp.value.value);
        }
        cur = cur.parentPath;
      }
      if (index && !path) path = parents.length ? "" : "/";
      if (path === undefined || !component) return;
      if (parents.length && !path.startsWith("/")) path = [...parents, path].join("/").replace(/\/+/g, "/").replace(/(.)\/$/, "$1");
      found.push({ path, component });
    },
    ObjectExpression(p) {
      const props = p.node.properties.filter((x: any) => x.type === "ObjectProperty") as any[];
      const pathProp = props.find((x) => x.key?.name === "path" && x.value.type === "StringLiteral");
      const elProp = props.find((x) => x.key?.name === "element");
      if (pathProp && elProp) {
        const component = elementName(elProp.value);
        if (component) found.push({ path: pathProp.value.value, component });
      }
    },
  });

  const seen = new Set<string>();
  const routes: Route[] = [];
  for (const { path, component } of found) {
    if (seen.has(path)) continue;
    seen.add(path);
    const spec = imports.get(component);
    const resolved = spec ? resolveImport(root, file, spec) : undefined;
    if (!resolved) warnings.push(`Route ${path}: could not resolve source for <${component}>.`);
    const notFound = path === "*";
    const dynamic = path.includes(":");
    routes.push({
      path,
      component,
      file: resolved ? relative(root, resolved) : undefined,
      wpSlug: notFound ? "404" : slugFromPath(path),
      title: notFound ? "Page not found" : titleFrom(path, component),
      dynamic,
      notFound,
      appOnly: isAppArea(path),
    });
  }
  if (routes.length === 0) warnings.push(`No <Route> declarations found in ${relative(root, file)}.`);
  return { routes, warnings };
}
