import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every export of a "use server" file is a public endpoint anyone can call with any arguments.
 * Identity must come from the session (requireCtx), never from a parameter. This guards against
 * helpers like loadCareer(userId) slipping into an actions file again.
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

/** Reviewed exceptions. switchWorkspaceAction takes the *target* workspace and checks membership from the session; setModeAction only sets a cookie. */
const ALLOWED = new Set(["switchWorkspaceAction", "setModeAction"]);

describe("server actions", () => {
  const actionFiles = files(path.resolve(__dirname, "..")).filter((f) => /^\s*["']use server["']/.test(readFileSync(f, "utf8")));

  it("there are server action files to check", () => {
    expect(actionFiles.length).toBeGreaterThan(5);
  });

  it("no exported action takes a user, member or workspace id as a parameter", () => {
    const bad: string[] = [];
    for (const f of actionFiles) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/export async function (\w+)\(([^)]*)\)/g)) {
        if (!ALLOWED.has(m[1]) && /\b(userId|memberId|workspaceId|ownerUserId)\b/.test(m[2])) bad.push(`${path.relative(process.cwd(), f)}: ${m[1]}(${m[2]})`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("every exported action that reads data checks the session", () => {
    const bad: string[] = [];
    for (const f of actionFiles) {
      const src = readFileSync(f, "utf8");
      const parts = src.split(/(?=export async function )/).slice(1);
      for (const body of parts) {
        const name = body.match(/export async function (\w+)/)![1];
        if (ALLOWED.has(name)) continue;
        if (!/requireCtx\(|getCtx\(|getSession\(|manager\(\)|admin\(\)|requirePlatformAdmin\(|assertPlatformAdmin\(|auth\.api\.getSession/.test(body)) bad.push(`${path.relative(process.cwd(), f)}: ${name}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
