import { chromium, type Browser, type Page } from "playwright-core";
import { existsSync } from "node:fs";

/** A serialised DOM node: enough to rebuild blocks without keeping a browser open. */
export interface DomNode {
  tag: string; // lower-case tag name, or "#text"
  text?: string; // for #text
  attrs?: Record<string, string>;
  children?: DomNode[];
  /** Raw outerHTML for nodes we never decompose (svg, form controls, tables...). */
  html?: string;
  /** True when the element is visually hidden (display:none / visibility:hidden). */
  hidden?: boolean;
}

export interface PageMeta {
  title: string;
  description?: string;
  canonical?: string;
  robots?: string;
  og: Record<string, string>;
  jsonLd: string[];
}

export interface RenderedPage {
  path: string;
  url: string;
  status: number;
  meta: PageMeta;
  /** Page content without the site header and footer. */
  main: DomNode[];
  header?: DomNode;
  footer?: DomNode;
  stylesheets: string[];
  screenshot?: Buffer;
}

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean) as string[];

const TRACKERS = /(googletagmanager|google-analytics|doubleclick|facebook\.net|connect\.facebook|hotjar|clarity\.ms|segment\.(io|com)|intercom|tawk\.to|crisp\.chat|posthog|mixpanel|tiktok|linkedin\.com\/px|snap\.licdn)/;

export async function launchBrowser(): Promise<Browser> {
  const executablePath = CHROME_CANDIDATES.find((p) => existsSync(p));
  return chromium.launch({ executablePath, args: ["--no-sandbox"] });
}

/** Runs inside the page: serialises the DOM into DomNode trees. Must be self-contained. */
function extractInPage() {
  const RAW = new Set(["svg", "form", "input", "select", "textarea", "table", "iframe", "video", "audio", "canvas", "picture", "details", "dialog"]);
  const SKIP = new Set(["script", "style", "noscript", "template", "link", "meta"]);
  const KEEP_ATTRS = ["class", "style", "disabled", "id", "href", "src", "srcset", "sizes", "alt", "title", "target", "rel", "type", "role", "aria-label", "loading", "width", "height", "colspan", "rowspan"];

  const ser = (n: Node): any => {
    if (n.nodeType === Node.TEXT_NODE) {
      const t = n.textContent ?? "";
      return t.trim() === "" && !t.includes(" ") ? (t.length ? { tag: "#text", text: " " } : null) : { tag: "#text", text: t };
    }
    if (n.nodeType !== Node.ELEMENT_NODE) return null;
    const el = n as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) return null;
    const cs = getComputedStyle(el);
    const hidden = cs.display === "none" || cs.visibility === "hidden";
    // Drop hidden nodes, except closed Radix content and responsive variants (md:hidden menus,
    // hidden md:flex bars) that are hidden only at the width we render at.
    const responsive = /(^|\s)(sm|md|lg|xl|2xl|max-sm|max-md|max-lg):(hidden|block|flex|inline|inline-flex|inline-block|grid|table|contents)(\s|$)/.test(el.getAttribute("class") ?? "");
    if (hidden && !responsive && !el.closest("[data-state]")) return null;
    const attrs: Record<string, string> = {};
    for (const a of KEEP_ATTRS) {
      const v = el.getAttribute(a);
      if (v !== null && v !== "") attrs[a] = a === "href" || a === "src" ? (el as any)[a] || v : v;
    }
    for (const a of Array.from(el.attributes))
      if (a.name.startsWith("data-state") || a.name.startsWith("aria-expanded") || a.name.startsWith("data-l2wp")) attrs[a.name] = a.value;
    if (RAW.has(tag)) return { tag, attrs, html: el.outerHTML, hidden };
    const children = Array.from(el.childNodes).map(ser).filter(Boolean);
    return { tag, attrs, children, hidden };
  };

  const root = document.querySelector("#root") ?? document.body;
  const header = root.querySelector("header");
  const footer = Array.from(root.querySelectorAll("footer")).pop() ?? null;
  const main = root.querySelector("main");
  let mainNodes: any[];
  if (main) {
    mainNodes = Array.from(main.childNodes).map(ser).filter(Boolean);
    // <main class="container py-12"> carries layout: keep it as a wrapper (the theme template owns <main>).
    const mc = (main.getAttribute("class") ?? "").trim();
    if (mc && mc !== "flex-1") mainNodes = [{ tag: "div", attrs: { class: mc }, children: mainNodes }];
  }
  else {
    // No <main>: take the root's content minus header/footer and fixed overlays (chat widgets, cookie bars).
    const container = root.children.length === 1 ? root.children[0] : root;
    mainNodes = Array.from(container.childNodes)
      .filter((c) => c !== header && c !== footer && !(c instanceof HTMLElement && getComputedStyle(c).position === "fixed"))
      .map(ser)
      .filter(Boolean);
  }
  const meta = (sel: string) => document.querySelector(sel)?.getAttribute("content") ?? undefined;
  const og: Record<string, string> = {};
  document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]').forEach((m) => {
    const k = m.getAttribute("property") ?? m.getAttribute("name");
    const v = m.getAttribute("content");
    if (k && v) og[k] = v;
  });
  return {
    meta: {
      title: document.title,
      description: meta('meta[name="description"]'),
      robots: meta('meta[name="robots"]'),
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? undefined,
      og,
      jsonLd: Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map((s) => s.textContent ?? ""),
    },
    main: mainNodes,
    header: header ? ser(header) : undefined,
    footer: footer ? ser(footer) : undefined,
    stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map((l) => (l as HTMLLinkElement).href),
  };
}

/**
 * Accordions (Radix/shadcn) unmount closed panels, so their answers are missing from the DOM.
 * Open each item in turn, keep a copy of its panel, close it again, then attach the copies
 * so the serialiser sees every question with its answer. Runs inside the page.
 */
async function captureAccordions() {
  const tick = () => new Promise((r) => setTimeout(r, 40));
  const headingOf = (b: Element) => b.closest("h1,h2,h3,h4,h5,h6");
  const triggers = Array.from(document.querySelectorAll("button[aria-expanded][aria-controls]")).filter(
    (b) => headingOf(b) && !b.getAttribute("aria-haspopup"),
  ) as HTMLButtonElement[];
  const panels = new Map<Element, Node>();
  for (const b of triggers) {
    const wasOpen = b.getAttribute("aria-expanded") === "true";
    // Some sites force-mount answers and keep them visible while "closed" (SEO): keep them open.
    const before = document.getElementById(b.getAttribute("aria-controls") ?? "");
    const shown = wasOpen || (!!before && before.getBoundingClientRect().height > 4);
    if (!wasOpen) {
      b.click();
      await tick();
    }
    const region = document.getElementById(b.getAttribute("aria-controls") ?? "");
    if (region) {
      const copy = region.cloneNode(true) as HTMLElement;
      copy.removeAttribute("hidden");
      copy.removeAttribute("style");
      copy.setAttribute("data-l2wp-panel", "1");
      panels.set(headingOf(b)!.parentElement!, copy);
      if (shown) headingOf(b)!.parentElement!.setAttribute("data-l2wp-open", "1");
    }
    if (!wasOpen) {
      b.click();
      await tick();
    }
  }
  for (const [item, copy] of panels) {
    item.setAttribute("data-l2wp-accordion", "1");
    item.querySelectorAll(":scope > [role=region]").forEach((r) => r.remove());
    item.appendChild(copy);
  }
  return panels.size;
}

async function settle(page: Page) {
  // Scroll through the page so lazy and in-view animations render, then return to the top.
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight / 2) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(300);
  await page.evaluate(captureAccordions);
}

export async function renderRoutes(
  baseUrl: string,
  paths: string[],
  opts: { concurrency?: number; screenshots?: boolean; width?: number } = {},
): Promise<RenderedPage[]> {
  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: opts.width ?? 1440, height: 900 }, reducedMotion: "reduce" });
  // Bundlers (tsx/esbuild) wrap named functions with __name(); define it so evaluate() works in the page.
  await context.addInitScript("globalThis.__name = (f) => f;");
  // Analytics and chat scripts slow rendering and never affect layout: skip them.
  await context.route(TRACKERS, (route) => route.abort());
  const results: RenderedPage[] = [];
  const queue = [...paths];
  const worker = async () => {
    const page = await context.newPage();
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      const url = new URL(path, baseUrl).href;
      try {
        const res = await page.goto(url, { waitUntil: "networkidle", timeout: 45_000 });
        await settle(page);
        const data = await page.evaluate(extractInPage);
        const screenshot = opts.screenshots ? await page.screenshot({ fullPage: true }) : undefined;
        results.push({ path, url, status: res?.status() ?? 0, ...(data as Omit<RenderedPage, "path" | "url" | "status">), screenshot });
      } catch (e) {
        results.push({ path, url, status: 0, meta: { title: "", og: {}, jsonLd: [] }, main: [], stylesheets: [] });
        console.warn(`Render failed for ${url}: ${(e as Error).message}`);
      }
    }
    await page.close();
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 4, paths.length) }, worker));
  await browser.close();
  return results.sort((a, b) => paths.indexOf(a.path) - paths.indexOf(b.path));
}
