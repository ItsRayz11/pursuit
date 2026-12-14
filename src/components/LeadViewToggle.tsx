"use client";
import { useSyncExternalStore } from "react";

type View = "popup" | "page";
const listeners = new Set<() => void>();
const read = (): View => (/(?:^|;\s*)leadview=page/.test(document.cookie) ? "page" : "popup");
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

/** Personal choice, kept in this browser: open a lead in a pop-up over the list, or on its own page. */
export function LeadViewToggle({ noun = "leads" }: { noun?: string }) {
  const v = useSyncExternalStore(subscribe, read, () => "popup" as View);
  const set = (x: View) => { document.cookie = `leadview=${x}; path=/; max-age=31536000; samesite=lax`; listeners.forEach((l) => l()); };
  return (
    <div className="segtoggle" role="group" aria-label={`Open ${noun} in`} title={`Open ${noun} in`}>
      <button type="button" className={v === "popup" ? "on" : ""} aria-pressed={v === "popup"} onClick={() => set("popup")}>Pop-up</button>
      <button type="button" className={v === "page" ? "on" : ""} aria-pressed={v === "page"} onClick={() => set("page")}>Full page</button>
    </div>
  );
}
