"use client";
import { useEffect } from "react";

/** Lets each `.rv` block of the landing rise into place once, as it enters the screen. Without this script every block is simply shown. */
export function Reveal() {
  useEffect(() => {
    const els = document.querySelectorAll<HTMLElement>(".land .rv");
    if (!els.length || !("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }, { rootMargin: "0px 0px -10% 0px" });
    // Blocks already on screen stay visible: only those below the fold are hidden, so nothing blinks on load.
    els.forEach((el) => { if (el.getBoundingClientRect().top > innerHeight) { el.classList.add("rv-wait"); io.observe(el); } });
    root.classList.add("rv-on");
    return () => io.disconnect();
  }, []);
  return null;
}
