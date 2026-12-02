"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Check, Plus } from "lucide-react";
import type { SaveResult } from "@/app/(app)/jobs/actions";

/** One-tap "save as application" / "add as lead" button that turns into a link to the created record. */
export function SaveButton({ action, label, doneLabel, saved, savedHref, quiet = false }: {
  action: () => Promise<SaveResult>; label: string; doneLabel: string; saved?: boolean; savedHref?: string;
  /** Outlined instead of filled: for lists where every row has the button. */
  quiet?: boolean;
}) {
  const [pending, start] = useTransition();
  const [res, setRes] = useState<SaveResult | null>(saved ? { ok: true } : null);
  if (res?.ok) {
    const href = res.leadId ? `/leads/${res.leadId}` : savedHref;
    return href
      ? <Link className="chip saved" href={href}><Check size={16} aria-hidden />{res.already ? "Already saved" : doneLabel}</Link>
      : <span className="chip saved"><Check size={16} aria-hidden />{doneLabel}</span>;
  }
  return (
    <>
      <button type="button" className={`chip ${quiet ? "accent" : "primary"}`} disabled={pending} onClick={() => start(async () => setRes(await action()))}>
        <Plus size={16} aria-hidden />{pending ? "Saving" : label}
      </button>
      {res?.error && <span className="err" role="alert">{res.error}</span>}
    </>
  );
}
