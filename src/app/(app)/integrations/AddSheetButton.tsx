"use client";
import { Plus } from "lucide-react";

/** The header's "Add spreadsheet": opens the connect form (kept in one spot further down the page) and brings it into view. */
export function AddSheetButton() {
  return (
    <button type="button" className="chip primary" onClick={() => {
      const d = document.getElementById("gs-connect") as HTMLDetailsElement | null;
      if (!d) return;
      d.open = true;
      d.scrollIntoView({ block: "center", behavior: "smooth" });
      d.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    }}><Plus size={16} aria-hidden />Add spreadsheet</button>
  );
}
