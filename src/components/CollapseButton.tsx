"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";

const EVT = "pursuit-collapse";
const key = (id: string) => `collapse:${id}`;
const subscribe = (cb: () => void) => {
  window.addEventListener(EVT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVT, cb); window.removeEventListener("storage", cb); };
};

/**
 * Folds the nearest [data-collapsible] container down to its [data-keep] children (its header).
 * The choice is remembered in this browser per id, so a section stays folded across visits.
 */
export function CollapseButton({ id, label }: { id: string; label: string }) {
  const folded = useSyncExternalStore(
    subscribe,
    () => { try { return localStorage.getItem(key(id)) === "1"; } catch { return false; } },
    () => false,
  );
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { ref.current?.closest("[data-collapsible]")?.toggleAttribute("data-collapsed", folded); }, [folded]);
  const toggle = () => {
    try { if (folded) localStorage.removeItem(key(id)); else localStorage.setItem(key(id), "1"); } catch { /* storage blocked: nothing is remembered */ }
    window.dispatchEvent(new Event(EVT));
  };
  return (
    <button ref={ref} type="button" className="collapse-btn" aria-expanded={!folded} aria-label={`${folded ? "Show" : "Hide"} ${label}`} title={folded ? "Show" : "Hide"} onClick={toggle}>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
  );
}
