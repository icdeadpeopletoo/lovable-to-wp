import type { DomNode } from "../render.js";

/**
 * Maps a rendered DOM tree to Gutenberg block markup.
 *
 * Principle: keep the original Tailwind classes on every block (className), so the
 * compiled Lovable CSS styles the WordPress page the same way, while text, images and
 * links become editable core blocks. Anything we cannot express safely as core blocks
 * becomes a core/html block with the original markup, and is counted in the stats.
 */

export interface MapStats {
  blocks: number;
  htmlFallbacks: number;
  fallbackReasons: Record<string, number>;
}

const INLINE = new Set(["a", "abbr", "b", "br", "code", "em", "i", "kbd", "mark", "q", "s", "small", "span", "strong", "sub", "sup", "time", "u", "svg", "img", "#text", "label"]);
const GROUP_TAGS = new Set(["div", "section", "article", "aside", "header", "footer", "main"]);
const CONTAINER_TAGS = new Set([...GROUP_TAGS, "nav", "span", "figure", "figcaption", "blockquote", "li", "ul", "ol", "dl", "dt", "dd", "address", "hgroup"]);

export const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => escHtml(s).replace(/"/g, "&quot;");
/** Block comment attributes are JSON; WordPress escapes these characters inside comments. */
const blockJson = (o: Record<string, unknown>) =>
  JSON.stringify(o)
    .replace(/--/g, "\\u002d\\u002d")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");

const rawCls = (n: DomNode) => (n.attrs?.class ?? "").trim().replace(/\s+/g, " ");
const isText = (n: DomNode) => n.tag === "#text";
const hasText = (n: DomNode): boolean => (isText(n) ? !!n.text?.trim() : (n.children ?? []).some(hasText) || !!n.html);

export function toHtml(n: DomNode): string {
  if (isText(n)) return escHtml(n.text ?? "");
  if (n.html) return n.html;
  const attrs = Object.entries(n.attrs ?? {})
    .filter(([k]) => !k.startsWith("data-state") && !k.startsWith("aria-expanded"))
    .map(([k, v]) => ` ${k}="${escAttr(v)}"`)
    .join("");
  if (["br", "img", "hr", "input", "source"].includes(n.tag)) return `<${n.tag}${attrs}>`;
  return `<${n.tag}${attrs}>${(n.children ?? []).map(toHtml).join("")}</${n.tag}>`;
}

const inner = (n: DomNode) => (n.children ?? []).map(toHtml).join("").trim();
const allInline = (n: DomNode): boolean => (n.children ?? []).every((c) => INLINE.has(c.tag) && (c.tag !== "span" || allInline(c)) && (c.tag !== "a" || allInline(c)));

/** Tailwind/shadcn "button look": inline-flex + padding or background, or role=button. */
export const looksLikeButton = (n: DomNode) => {
  if (n.tag !== "a" && n.tag !== "button") return false;
  const c = rawCls(n);
  return n.attrs?.role === "button" || (/\binline-flex\b/.test(c) && /\b(bg-|border|px-|h-\d)/.test(c));
};

const TW_BREAKPOINTS: Record<string, string> = { sm: "640px", md: "768px", lg: "1024px", xl: "1280px", "2xl": "1536px" };
const DISPLAY = /^(?:(sm|md|lg|xl|2xl):)?(flex|inline-flex|grid|inline-grid|block|inline-block|hidden)$/;
const cssEscape = (c: string) => c.replace(/([^a-zA-Z0-9_-])/g, "\\$1");

/** Small stable hash for generated class names. */
const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

export class BlockMapper {
  stats: MapStats = { blocks: 0, htmlFallbacks: 0, fallbackReasons: {} };
  /** CSS generated while mapping (inline styles moved to classes, display overrides). Shared across pages. */
  constructor(public css: Map<string, string> = new Map()) {}

  /**
   * Class list for a block: the original Tailwind classes, plus a generated class carrying
   * the element's inline style (core blocks cannot store arbitrary style attributes).
   */
  private cls(n: DomNode): string {
    const base = rawCls(n);
    const style = n.attrs?.style?.trim();
    if (!style) return base;
    const name = `l2wp-s-${hash(style)}`;
    this.css.set(`.${name}`, `.${name} { ${style.replace(/;?\s*$/, ";")} }`);
    return [base, name].filter(Boolean).join(" ");
  }

  /** WordPress sets .wp-block-buttons > .wp-block-button { display: inline-block }; restore Tailwind's display. */
  private buttonDisplay(classes: string) {
    for (const c of classes.split(" ")) {
      const m = c.match(DISPLAY);
      if (!m) continue;
      const value = m[2] === "hidden" ? "none" : m[2];
      const rule = `.wp-block-buttons > .wp-block-button.l2wp-btn.${cssEscape(c)} { display: ${value}; }`;
      this.css.set(`btn-display:${c}`, m[1] ? `@media (min-width: ${TW_BREAKPOINTS[m[1]]}) { ${rule} }` : rule);
    }
  }

  private block(name: string, attrs: Record<string, unknown>, html: string, selfClosing = false): string {
    this.stats.blocks++;
    const a = Object.keys(attrs).length ? ` ${blockJson(attrs)}` : "";
    if (selfClosing) return `<!-- wp:${name}${a} /-->`;
    return `<!-- wp:${name}${a} -->\n${html}\n<!-- /wp:${name} -->`;
  }

  private fallback(n: DomNode, reason: string): string {
    this.stats.htmlFallbacks++;
    this.stats.fallbackReasons[reason] = (this.stats.fallbackReasons[reason] ?? 0) + 1;
    return this.block("html", {}, toHtml(n));
  }

  private withClass(attrs: Record<string, unknown>, c: string) {
    return c ? { ...attrs, className: c } : attrs;
  }

  heading(n: DomNode): string {
    const level = Number(n.tag[1]);
    const c = this.cls(n);
    const attrs = this.withClass(level === 2 ? {} : { level }, c);
    return this.block("heading", attrs, `<${n.tag} class="wp-block-heading${c ? " " + c : ""}">${inner(n)}</${n.tag}>`);
  }

  paragraph(n: DomNode, content = inner(n)): string {
    const c = this.cls(n);
    return this.block("paragraph", this.withClass({}, c), c ? `<p class="${escAttr(c)}">${content}</p>` : `<p>${content}</p>`);
  }

  image(n: DomNode): string {
    const src = n.attrs?.src;
    if (!src) return "";
    const c = this.cls(n);
    const alt = n.attrs?.alt ?? "";
    const className = ["l2wp-img", c].filter(Boolean).join(" ");
    return this.block(
      "image",
      { className },
      `<figure class="wp-block-image ${escAttr(className)}"><img src="${escAttr(src)}" alt="${escAttr(alt)}"/></figure>`,
    );
  }

  button(n: DomNode): string {
    const c = this.cls(n);
    const href = n.tag === "a" ? n.attrs?.href : undefined;
    const className = ["l2wp-btn", c].filter(Boolean).join(" ");
    this.buttonDisplay(c);
    const link = href
      ? `<a class="wp-block-button__link wp-element-button" href="${escAttr(href)}">${inner(n)}</a>`
      : `<a class="wp-block-button__link wp-element-button">${inner(n)}</a>`;
    const btn = this.block("button", { className }, `<div class="wp-block-button ${escAttr(className)}">${link}</div>`);
    return btn;
  }

  buttons(nodes: DomNode[], wrapperClass = ""): string {
    const className = ["l2wp-buttons", wrapperClass].filter(Boolean).join(" ");
    return this.block("buttons", { className }, `<div class="wp-block-buttons ${escAttr(className)}">${nodes.map((b) => this.button(b)).join("\n")}</div>`);
  }

  list(n: DomNode): string {
    const items = (n.children ?? []).filter((c) => !isText(c) || c.text?.trim());
    // core/list items hold only rich text; lists of cards or controls keep their exact markup.
    if (!items.every((i) => i.tag === "li" && allInline(i))) return this.fallback(n, "complex list");
    const c = this.cls(n);
    const ordered = n.tag === "ol";
    const lis = items.map((li) => {
      const lc = this.cls(li);
      return this.block("list-item", this.withClass({}, lc), lc ? `<li class="${escAttr(lc)}">${inner(li)}</li>` : `<li>${inner(li)}</li>`);
    });
    const attrs = this.withClass(ordered ? { ordered: true } : {}, c);
    return this.block("list", attrs, `<${n.tag} class="wp-block-list${c ? " " + escAttr(c) : ""}">${lis.join("\n")}</${n.tag}>`);
  }

  group(n: DomNode): string {
    const tagName = GROUP_TAGS.has(n.tag) ? n.tag : "div";
    const c = this.cls(n);
    const attrs: Record<string, unknown> = { layout: { type: "default" } };
    if (tagName !== "div") attrs.tagName = tagName;
    if (n.attrs?.id) attrs.anchor = n.attrs.id;
    if (c) attrs.className = c;
    const kids = this.children(n.children ?? []);
    const id = n.attrs?.id ? ` id="${escAttr(n.attrs.id)}"` : "";
    return this.block("group", attrs, `<${tagName}${id} class="wp-block-group${c ? " " + escAttr(c) : ""}">${kids}</${tagName}>`);
  }

  /** Map a list of sibling nodes, merging runs of button-like links into one core/buttons block. */
  children(nodes: DomNode[]): string {
    const out: string[] = [];
    let run: DomNode[] = [];
    const flush = () => {
      if (run.length) out.push(this.buttons(run));
      run = [];
    };
    for (const n of nodes) {
      if (isText(n) && !n.text?.trim()) continue;
      if (looksLikeButton(n)) {
        run.push(n);
        continue;
      }
      flush();
      const b = this.node(n);
      if (b) out.push(b);
    }
    flush();
    return out.join("\n\n");
  }

  /** shadcn accordion item (captured with its panel) becomes a native core/details block. */
  details(n: DomNode): string {
    const kids = (n.children ?? []).filter((c) => !isText(c));
    const heading = kids.find((c) => /^h[1-6]$/.test(c.tag));
    const panel = kids.find((c) => c.attrs?.["data-l2wp-panel"]);
    const textOf = (x: DomNode): string => (isText(x) ? x.text ?? "" : x.tag === "svg" || x.html ? "" : (x.children ?? []).map(textOf).join(""));
    const summary = escHtml((heading ? textOf(heading) : "").replace(/\s+/g, " ").trim());
    // The panel usually wraps its content in one padding div; map that div's children.
    let body = panel?.children ?? [];
    const only = body.filter((c) => !isText(c) || c.text?.trim());
    if (only.length === 1 && !isText(only[0]) && only[0].tag === "div") body = only[0].children ?? [];
    const c = ["l2wp-faq", this.cls(n)].filter(Boolean).join(" ");
    const open = !!n.attrs?.["data-l2wp-open"];
    return this.block("details", open ? { showContent: true, className: c } : { className: c }, `<details class="wp-block-details ${escAttr(c)}"${open ? " open" : ""}><summary>${summary}</summary>${this.children(body)}</details>`);
  }

  node(n: DomNode): string {
    if (n.attrs?.["data-l2wp-accordion"]) return this.details(n);
    if (isText(n)) return n.text?.trim() ? this.paragraph({ tag: "p" }, escHtml(n.text.trim())) : "";
    if (/^h[1-6]$/.test(n.tag)) return this.heading(n);
    if (n.tag === "p") return this.paragraph(n);
    if (n.tag === "img") return this.image(n);
    if (n.tag === "hr") return this.block("separator", this.withClass({}, this.cls(n)), `<hr class="wp-block-separator has-alpha-channel-opacity${this.cls(n) ? " " + escAttr(this.cls(n)) : ""}"/>`);
    if (n.tag === "ul" || n.tag === "ol") return this.list(n);
    if (looksLikeButton(n)) return this.buttons([n]);
    if (n.html) return this.fallback(n, n.tag);
    if (n.attrs?.["data-state"] || n.attrs?.["aria-expanded"]) return this.fallback(n, "interactive component");
    if (!hasText(n) && !(n.children ?? []).some((c) => c.tag === "img" || c.html)) {
      // Decorative empty element (background blob, divider): keep as-is so the layout holds.
      return this.fallback(n, "decorative");
    }
    if (CONTAINER_TAGS.has(n.tag) || n.tag === "nav") {
      // A container whose content is only inline (a label, a badge, a link with an icon) reads as a paragraph.
      if (allInline(n) && !(n.children ?? []).some(looksLikeButton)) return this.paragraph(n);
      return this.group(n);
    }
    // A link wrapping block content (a clickable card) cannot live inside a paragraph, and core has no
    // linkable group block: keep it as HTML until the runtime plugin ships its link-group block.
    if (n.tag === "a" && !allInline(n)) return this.fallback(n, "link card");
    if (INLINE.has(n.tag)) return this.paragraph({ tag: "p" }, toHtml(n));
    return this.fallback(n, n.tag);
  }

  map(nodes: DomNode[]): string {
    return this.children(nodes) + "\n";
  }
}

/** CSS that makes core block wrappers transparent so the Tailwind classes drive the layout. */
export const BLOCK_RESET_CSS = `/* lovable-to-wp: let the original Tailwind classes drive layout inside converted blocks. */
.wp-block-group { box-sizing: border-box; }
:where(.is-layout-flow) > * { margin-block-start: 0; margin-block-end: 0; }
.wp-block-image.l2wp-img { margin: 0; }
.wp-block-image.l2wp-img img { width: inherit; max-width: 100%; height: inherit; object-fit: inherit; border-radius: inherit; }
.wp-block-buttons.l2wp-buttons { display: contents; }
.wp-block-button.l2wp-btn { cursor: pointer; }
.wp-block-button.l2wp-btn > .wp-block-button__link { all: unset; display: contents; }
/* Converted shadcn accordions (core/details). */
.wp-block-details.l2wp-faq > summary { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 1rem 0; font-weight: 500; cursor: pointer; list-style: none; }
.wp-block-details.l2wp-faq > summary::-webkit-details-marker { display: none; }
.wp-block-details.l2wp-faq > summary::after { content: ""; flex: none; width: 0.5rem; height: 0.5rem; margin-right: 0.25rem; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); opacity: 0.6; transition: transform 0.2s; }
.wp-block-details.l2wp-faq[open] > summary::after { transform: rotate(-135deg); }
.wp-block-details.l2wp-faq > summary:hover { text-decoration: underline; }
.wp-block-details.l2wp-faq > :not(summary) { padding-bottom: 1rem; }
`;
