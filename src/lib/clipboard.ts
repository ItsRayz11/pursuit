/** What copyText needs from the browser. Passed in by tests; the real browser is used by default. */
export type CopyEnv = {
  clipboard?: { writeText(t: string): Promise<void> };
  makeArea(): { value: string; style: Record<string, string> | CSSStyleDeclaration; setAttribute(k: string, v: string): void; select(): void; remove(): void };
  attach(el: unknown): void;
  exec(): boolean;
};

const browser = (): CopyEnv => ({
  clipboard: typeof navigator !== "undefined" ? navigator.clipboard : undefined,
  makeArea: () => document.createElement("textarea"),
  attach: (el) => document.body.appendChild(el as Node),
  // Deprecated but still the only way on plain http and in some in-app browsers.
  exec: () => document.execCommand("copy"),
});

/** Copies text. Tries the clipboard API, then a hidden text box. Returns false instead of throwing when neither works. */
export async function copyText(text: string, env: CopyEnv = browser()): Promise<boolean> {
  try { if (env.clipboard) { await env.clipboard.writeText(text); return true; } } catch { /* refused or not focused: try the old way */ }
  let area: ReturnType<CopyEnv["makeArea"]> | null = null;
  const had = typeof document !== "undefined" ? document.activeElement : null;
  try {
    area = env.makeArea();
    area.value = text;
    area.setAttribute("readonly", "");
    Object.assign(area.style, { position: "fixed", top: "0", left: "0", opacity: "0", pointerEvents: "none" });
    env.attach(area);
    area.select();
    return env.exec();
  } catch { return false; } finally {
    // Never leave the hidden box behind, and give focus back to where the person was.
    try { area?.remove(); } catch { /* already gone */ }
    if (had && typeof (had as HTMLElement).focus === "function") (had as HTMLElement).focus({ preventScroll: true });
  }
}
