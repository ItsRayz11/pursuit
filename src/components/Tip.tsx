"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Info } from "lucide-react";

/**
 * A small (i) that explains something on hover, focus or tap, so the page itself can stay short.
 * Tap opens it (touch screens never hover); Escape, leaving it or tapping elsewhere closes it. The box is nudged back inside the screen.
 */
export function Tip({ children, label = "More info" }: { children: React.ReactNode; label?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const wrap = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const over = r.right - (window.innerWidth - 8);
    const under = 8 - r.left;
    if (over > 0) setShift((s) => s - over);
    else if (under > 0) setShift((s) => s + under);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const show = () => setOpen(true);
  const hide = () => { setOpen(false); setShift(0); };
  return (
    <span ref={wrap} className="tip" onMouseEnter={show} onMouseLeave={hide}>
      <button type="button" className="tip-btn" aria-label={label} aria-describedby={open ? id : undefined} aria-expanded={open}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); show(); }} onFocus={show} onBlur={hide}>
        <Info size={14} aria-hidden="true" />
      </button>
      {open && <span ref={box} id={id} role="tooltip" className="tip-box" style={{ marginLeft: shift }}>{children}</span>}
    </span>
  );
}
