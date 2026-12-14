import { test } from "node:test";
import assert from "node:assert/strict";
import { BlockMapper } from "../src/map/blocks.ts";
import { localiseLinks } from "../src/convert.ts";
import type { DomNode } from "../src/render.ts";

const t = (text: string): DomNode => ({ tag: "#text", text });
const el = (tag: string, cls: string, children: DomNode[] = [], attrs: Record<string, string> = {}): DomNode => ({
  tag,
  attrs: { ...(cls && { class: cls }), ...attrs },
  children,
});

test("maps headings, paragraphs and groups and keeps Tailwind classes", () => {
  const m = new BlockMapper();
  const out = m.map([el("section", "py-20 bg-muted", [el("h2", "text-3xl font-bold", [t("How it works")]), el("p", "text-muted-foreground", [t("Three steps & done")])])]);
  assert.match(out, /<!-- wp:group \{"layout":\{"type":"default"\},"tagName":"section","className":"py-20 bg-muted"\} -->/);
  assert.match(out, /<h2 class="wp-block-heading text-3xl font-bold">How it works<\/h2>/);
  assert.match(out, /<p class="text-muted-foreground">Three steps &amp; done<\/p>/);
  assert.equal(m.stats.htmlFallbacks, 0);
});

test("groups adjacent shadcn buttons into one core/buttons block and restores display", () => {
  const css = new Map<string, string>();
  const m = new BlockMapper(css);
  const btn = (label: string) => el("a", "inline-flex items-center bg-primary px-4 h-10", [t(label)], { href: "/quote" });
  const out = m.map([el("div", "flex gap-3", [btn("Get a quote"), btn("Compare")])]);
  assert.equal((out.match(/<!-- wp:buttons /g) ?? []).length, 1);
  assert.equal((out.match(/<!-- wp:button /g) ?? []).length, 2);
  assert.match(out, /<a class="wp-block-button__link wp-element-button" href="\/quote">Get a quote<\/a>/);
  assert.ok([...css.values()].some((r) => r.includes(".inline-flex { display: inline-flex; }")));
});

test("moves inline styles to generated classes", () => {
  const css = new Map<string, string>();
  const out = new BlockMapper(css).map([el("div", "h-2 bg-primary", [el("p", "", [t("33%")])], { style: "width: 33%" })]);
  const rule = [...css.values()].find((r) => r.includes("width: 33%"));
  assert.ok(rule);
  const name = rule!.match(/\.(l2wp-s-\w+)/)![1];
  assert.match(out, new RegExp(`class="wp-block-group h-2 bg-primary ${name}"`));
});

test("falls back to HTML for forms and link cards", () => {
  const m = new BlockMapper();
  const out = m.map([
    { tag: "form", attrs: {}, html: '<form><input name="email"></form>' },
    el("a", "rounded-xl border p-6", [el("div", "", [el("h3", "", [t("Card")])])], { href: "/x" }),
  ]);
  assert.equal(m.stats.htmlFallbacks, 2);
  assert.deepEqual(Object.keys(m.stats.fallbackReasons).sort(), ["form", "link card"]);
  assert.match(out, /<!-- wp:html -->\n<form>/);
});

test("lists of inline items become core/list", () => {
  const out = new BlockMapper().map([el("ul", "space-y-2", [el("li", "flex", [t("One")]), el("li", "", [el("strong", "", [t("Two")])])])]);
  assert.match(out, /<ul class="wp-block-list space-y-2"><!-- wp:list-item \{"className":"flex"\} -->/);
  assert.match(out, /<li><strong>Two<\/strong><\/li>/);
});

test("rewrites internal links to relative paths", () => {
  const html = '<a href="https://www.example.co.za/guides/x">a</a> <a href="https://example.co.za">b</a> <a href="https://other.com/y">c</a>';
  assert.equal(localiseLinks(html, "https://example.co.za"), '<a href="/guides/x">a</a> <a href="/">b</a> <a href="https://other.com/y">c</a>');
});
