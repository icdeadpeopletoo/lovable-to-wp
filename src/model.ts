/**
 * The neutral site model. Every analyzer writes into it and every emitter
 * (block theme now, Elementor or headless later) reads from it.
 */

export interface SiteModel {
  name: string;
  slug: string;
  sourceDir: string;
  routes: Route[];
  tokens: DesignTokens;
  /** Supabase usage found in the code (informational in the MVP). */
  supabase: SupabaseUsage;
  warnings: string[];
}

export interface Route {
  /** URL path as declared in React Router, e.g. "/", "/about", "/blog/:slug". */
  path: string;
  /** Component name used as the route element, e.g. "Index". */
  component: string;
  /** Source file of that component, relative to the project root, when resolvable. */
  file?: string;
  /** WordPress page path ("" for the front page, "tools/calculator" for nested pages). */
  wpSlug: string;
  /** Human title derived from the path or component. */
  title: string;
  /** Dynamic routes (":param") become CPT single templates later, not pages. */
  dynamic: boolean;
  /** The catch-all ("*") route maps to the 404 template. */
  notFound: boolean;
  /** Logged-in app areas (admin, dashboard, account) are not converted to public pages. */
  appOnly: boolean;
  /** Set when the route is one item of a repeated collection (/guides/x): imported as a custom post type. */
  collection?: string;
}

export interface ColorToken {
  /** shadcn variable name without dashes, e.g. "primary", "primary-foreground". */
  slug: string;
  name: string;
  /** Resolved CSS colour, e.g. "hsl(222.2 47.4% 11.2%)". */
  value: string;
}

export interface DesignTokens {
  colors: ColorToken[];
  darkColors: ColorToken[];
  fontFamilies: { slug: string; name: string; fontFamily: string }[];
  radius?: string;
  /** Tailwind container max width if configured, e.g. "1400px". */
  containerWidth?: string;
}

export interface SupabaseUsage {
  used: boolean;
  tables: string[];
  auth: boolean;
  functions: string[];
  storage: boolean;
}
