import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Accepts a local folder or a git URL (Lovable's GitHub export).
 * Git sources are shallow-cloned into .work/<name>.
 */
export function ingest(source: string, workDir = ".work"): string {
  const isGit = /^(https?:\/\/|git@)/.test(source) || source.endsWith(".git");
  if (!isGit) {
    const dir = resolve(source);
    if (!existsSync(join(dir, "package.json"))) throw new Error(`${dir} does not look like a Lovable project (no package.json).`);
    return dir;
  }
  const name = source.replace(/\.git$/, "").split(/[/:]/).pop() || "project";
  const dest = resolve(workDir, name);
  mkdirSync(resolve(workDir), { recursive: true });
  rmSync(dest, { recursive: true, force: true });
  // execFile with an argument array: the URL is never interpreted by a shell.
  execFileSync("git", ["clone", "--depth", "1", "--", source, dest], { stdio: "inherit" });
  return dest;
}
