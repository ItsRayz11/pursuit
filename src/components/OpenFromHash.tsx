"use client";
import { useEffect } from "react";

/**
 * Opens the collapsed section a link points at (/settings#keys), and keeps doing so when the hash changes.
 * Also opens any closed section that holds a field failing validation, so the browser can show its message:
 * otherwise a form that spans several sections refuses to submit without saying why.
 */
export function OpenFromHash() {
  useEffect(() => {
    const open = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const el = id ? document.getElementById(id) : null;
      const d = el?.closest("details") ?? (el instanceof HTMLDetailsElement ? el : null);
      if (d) { d.open = true; el?.scrollIntoView({ block: "start" }); }
    };
    const invalid = (e: Event) => {
      for (let d = (e.target as Element | null)?.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
    };
    open();
    window.addEventListener("hashchange", open);
    document.addEventListener("invalid", invalid, true);
    return () => { window.removeEventListener("hashchange", open); document.removeEventListener("invalid", invalid, true); };
  }, []);
  return null;
}
