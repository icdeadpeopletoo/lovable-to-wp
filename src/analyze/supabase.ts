import { readFileSync } from "node:fs";
import fg from "fast-glob";
import type { SupabaseUsage } from "../model.js";

/** Scan source for Supabase client usage so the report can flag what needs phase-2 handling. */
export function analyzeSupabase(root: string): SupabaseUsage {
  const files = fg.sync(["src/**/*.{ts,tsx,js,jsx}"], { cwd: root, absolute: true, ignore: ["**/node_modules/**"] });
  const tables = new Set<string>();
  const functions = new Set<string>();
  let used = false;
  let auth = false;
  let storage = false;
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    if (!/supabase/i.test(src)) continue;
    if (/@supabase\/supabase-js|supabase\.(from|auth|functions|storage)/.test(src)) used = true;
    for (const m of src.matchAll(/\.from\(\s*["'`]([\w-]+)["'`]\s*\)/g)) tables.add(m[1]);
    for (const m of src.matchAll(/functions\.invoke\(\s*["'`]([\w-]+)["'`]/g)) functions.add(m[1]);
    if (/supabase\.auth\.(signIn|signUp|getSession|getUser|onAuthStateChange)/.test(src)) auth = true;
    if (/supabase\.storage/.test(src)) storage = true;
  }
  return { used, tables: [...tables].sort(), auth, functions: [...functions].sort(), storage };
}
