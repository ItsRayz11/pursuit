"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";

export type TileItem = {
  id: string;
  title: string;
  /** One short line under the title: the state of what is inside ("OpenAI connected", "3 of 4 done"). */
  meta?: React.ReactNode;
  tone?: "ok" | "warn" | "crit" | "mute" | "acc";
  icon?: React.ReactNode;
  content: React.ReactNode;
};

const store = (id: string) => `tiles:${id}`;

/**
 * Sections shown as a grid of small boxes. Clicking one opens its details in one panel under the grid; clicking it again,
 * or the close button, folds it. Every panel stays in the page (hidden), so forms, links to #ids and field validation work.
 * The open box is remembered per grid in this browser. A link to #id (a box, or anything inside one) opens that box.
 */
export function Tiles({ id, items, label, remember = true }: { id: string; items: TileItem[]; label: string; remember?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const choose = useCallback((next: string | null, scroll = false) => {
    setOpen(next);
    if (remember) try { if (next) localStorage.setItem(store(id), next); else localStorage.removeItem(store(id)); } catch { /* storage blocked */ }
    if (next && scroll) requestAnimationFrame(() => panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }, [id, remember]);

  useEffect(() => {
    const fromHash = () => {
      const h = decodeURIComponent(location.hash.slice(1));
      if (!h) return false;
      const hit = items.find((t) => t.id === h) ?? items.find((t) => document.getElementById(`tile-${id}-${t.id}`)?.querySelector(`[id="${CSS.escape(h)}"]`));
      if (hit) choose(hit.id, true);
      return Boolean(hit);
    };
    // After the first paint, so the server and browser render the same closed grid first.
    const first = requestAnimationFrame(() => {
      if (fromHash() || !remember) return;
      try { const saved = localStorage.getItem(store(id)); if (saved && items.some((t) => t.id === saved)) setOpen(saved); } catch { /* storage blocked */ }
    });
    // A field failing validation in a closed box: open that box so the browser can show its message.
    const invalid = (e: Event) => {
      const panel = (e.target as Element | null)?.closest?.(`[data-tiles="${id}"]`);
      const t = panel?.getAttribute("data-tile");
      if (t) setOpen(t);
    };
    window.addEventListener("hashchange", fromHash);
    document.addEventListener("invalid", invalid, true);
    return () => { cancelAnimationFrame(first); window.removeEventListener("hashchange", fromHash); document.removeEventListener("invalid", invalid, true); };
    // items change identity on every render; their ids do not
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, choose, items.map((t) => t.id).join("|")]);

  const current = items.find((t) => t.id === open);
  return (
    <div className="tiles-wrap">
      <div className="tiles" role="group" aria-label={label}>
        {items.map((t) => {
          const on = t.id === open;
          return (
            <button key={t.id} type="button" id={t.id} className={`tile glass${on ? " on" : ""}`} aria-expanded={on} aria-controls={`tile-${id}-${t.id}`}
              onClick={() => choose(on ? null : t.id, true)}>
              {t.icon && <span className="tile-ic" aria-hidden>{t.icon}</span>}
              <span className="tile-txt">
                <b>{t.title}</b>
                {t.meta != null && <span className={`tile-meta${t.tone ? ` t-${t.tone}` : ""}`}>{t.meta}</span>}
              </span>
              <ChevronDown size={16} className="tile-chev" aria-hidden />
            </button>
          );
        })}
      </div>
      <div ref={panelRef} className={current ? "tile-panel-wrap" : undefined}>
        {items.map((t) => (
          <section key={t.id} id={`tile-${id}-${t.id}`} data-tiles={id} data-tile={t.id} className="panel glass tile-panel" hidden={t.id !== open} aria-label={t.title}>
            <div className="tile-panel-head">
              <h2>{t.title}</h2>
              {t.meta != null && <span className="fold-meta">{t.meta}</span>}
              <button type="button" className="collapse-btn" aria-label={`Close ${t.title}`} title="Close" onClick={() => choose(null)}><X size={16} aria-hidden /></button>
            </div>
            {t.content}
          </section>
        ))}
      </div>
    </div>
  );
}
