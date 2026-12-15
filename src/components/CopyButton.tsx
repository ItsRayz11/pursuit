"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyText } from "@/lib/clipboard";

/**
 * Copies text with a short "Copied" confirmation that screen readers hear too.
 * `iconOnly` is the small icon next to a message. When the browser refuses, it says how to copy by hand instead of failing silently.
 */
export function CopyButton({ text, label = "Copy", iconOnly = false, ariaLabel, onCopied, className }: {
  text: string; label?: string; iconOnly?: boolean; ariaLabel?: string; onCopied?: () => void; className?: string;
}) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const name = ariaLabel ?? (iconOnly ? "Copy message" : label);
  const click = async () => {
    const ok = await copyText(text);
    setState(ok ? "done" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), ok ? 1500 : 6000);
    if (ok) onCopied?.();
  };
  const said = state === "done" ? "Copied" : state === "failed" ? "Could not copy. Press and hold the text (or select it) to copy it." : "";
  return (
    <>
      <button type="button" className={`chip${iconOnly ? " icon-btn" : ""}${className ? ` ${className}` : ""}`} onClick={click} disabled={!text.trim()}
        aria-label={iconOnly ? (state === "done" ? "Copied" : name) : undefined} title={iconOnly ? name : undefined} data-copied={state === "done" || undefined}>
        {state === "done" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
        {!iconOnly && (state === "done" ? "Copied" : label)}
      </button>
      <span className={state === "failed" ? "copy-failed" : "sr-only"} role="status" aria-live="polite">{said}</span>
    </>
  );
}
