"use client";
import { useState } from "react";
import { MessageCircleReply } from "lucide-react";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Sheet } from "@/components/FollowUpActions";
import { theyRepliedAction } from "@/app/(app)/leads/followup-actions";

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** Pursuit cannot see WhatsApp, so the person says when a lead answered. Their words are optional; the next draft uses them. */
export function TheyReplied({ leadId, name, iconOnly = false }: { leadId: string; name: string; iconOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState({ max: "", value: "" });
  const d = when.value ? new Date(when.value) : null;
  const iso = d && !Number.isNaN(d.getTime()) ? d.toISOString() : ""; // a browser without a date picker may send any text
  return (
    <>
      <button type="button" className="chip" aria-label={`They replied: ${name}`} title={iconOnly ? "They replied" : undefined}
        onClick={() => { const now = localInput(new Date()); setWhen({ max: now, value: now }); setOpen(true); }}>
        <MessageCircleReply size={16} aria-hidden />{!iconOnly && "They replied"}
      </button>
      {open && (
        <Sheet title={`${name} replied`} onClose={() => setOpen(false)}>
          <ActionForm action={theyRepliedAction} className="panel" onOk={() => setOpen(false)}>
            <input type="hidden" name="leadId" value={leadId} />
            <label className="field"><span>What they said (optional)</span>
              <textarea name="text" rows={3} className="grow" maxLength={4000} placeholder="Paste their message, so the next one answers it" /></label>
            <label className="field"><span>When</span>
              <input type="datetime-local" max={when.max} value={when.value} required onChange={(e) => setWhen((w) => ({ ...w, value: e.target.value }))} /></label>
            <input type="hidden" name="at" value={iso} />
            <Submit className="chip primary">Save reply</Submit>
          </ActionForm>
        </Sheet>
      )}
    </>
  );
}
