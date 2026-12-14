"use client";
import { useEffect } from "react";

/** Opens the collapsed section a link points at (/settings#keys), and keeps doing so when the hash changes. */
export function OpenFromHash() {
  useEffect(() => {
    const open = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const el = id ? document.getElementById(id) : null;
      const d = el?.closest("details") ?? (el instanceof HTMLDetailsElement ? el : null);
      if (d) { d.open = true; el?.scrollIntoView({ block: "start" }); }
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
