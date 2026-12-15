"use client";
import { useState } from "react";
import { FileText, Globe, Link2, PenLine, RefreshCw, Trash2, Upload } from "lucide-react";
import { ActionForm, Submit } from "@/components/ActionForm";
import { addKnowledgeFileAction, addKnowledgeLinkAction, addKnowledgeTextAction, deleteKnowledgeAction, refreshKnowledgeAction, updateKnowledgeAction } from "./knowledge-actions";

export type KnowledgeRow = { id: string; kind: string; title: string; source: string | null; scope: string; use: string; chars: number; createdAt: string };
type Tab = { key: string; title: string };

const USES: [string, string][] = [["all", "All AI drafts"], ["outreach", "First outreach"], ["followup", "Follow-ups"], ["applications", "Job applications"]];
const ICON: Record<string, React.ReactNode> = { file: <FileText size={16} aria-hidden />, link: <Globe size={16} aria-hidden />, text: <PenLine size={16} aria-hidden /> };
const FILES = ".pdf,.docx,.txt,.md,.csv,.json";

/** Which leads and which drafts a source is for. Shared by every add form and the edit row. */
function Targeting({ tabs, scope = "all", use = "all" }: { tabs: Tab[]; scope?: string; use?: string }) {
  return (
    <>
      <label className="field"><span>Use for leads in</span>
        <select name="scope" defaultValue={scope}><option value="all">Every lead</option>{tabs.map((t) => <option key={t.key} value={t.key}>Sheet tab: {t.title}</option>)}</select></label>
      <label className="field"><span>Use in</span>
        <select name="use" defaultValue={use}>{USES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
    </>
  );
}

/**
 * Settings > Workspace > Knowledge: files, links and text the AI reads before it writes a draft. Only the text is kept.
 * Each source can be limited to one sheet tab's leads and to one kind of draft.
 */
export function Knowledge({ items, tabs, canEdit }: { items: KnowledgeRow[]; tabs: Tab[]; canEdit: boolean }) {
  const [adding, setAdding] = useState<"file" | "link" | "text" | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const tabName = (k: string) => (k === "all" ? "Every lead" : tabs.find((t) => t.key === k)?.title ?? "Removed tab");
  const flip = (m: "file" | "link" | "text") => setAdding((x) => (x === m ? null : m));
  const done = () => setAdding(null);
  return (
    <div className="kb">
      {canEdit && (
        <div className="kb-add" role="group" aria-label="Add knowledge">
          <button type="button" className={`chip${adding === "file" ? " primary" : ""}`} aria-expanded={adding === "file"} onClick={() => flip("file")}><Upload size={16} aria-hidden />Upload file</button>
          <button type="button" className={`chip${adding === "link" ? " primary" : ""}`} aria-expanded={adding === "link"} onClick={() => flip("link")}><Link2 size={16} aria-hidden />Website or social link</button>
          <button type="button" className={`chip${adding === "text" ? " primary" : ""}`} aria-expanded={adding === "text"} onClick={() => flip("text")}><PenLine size={16} aria-hidden />Text entry</button>
        </div>
      )}
      {adding === "file" && (
        <ActionForm action={addKnowledgeFileAction} className="kb-form" onOk={done}>
          <label className="field kb-wide"><span>File (PDF, Word, text, CSV; up to 4 MB)</span><input type="file" name="file" accept={FILES} required onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.setCustomValidity(f && f.size > 4 * 1024 * 1024 ? "That file is over 4 MB. Split it or paste the important part as text." : "");
            e.target.reportValidity();
          }} /></label>
          <label className="field"><span>Title (optional)</span><input type="text" name="title" maxLength={120} placeholder="Taken from the file name" /></label>
          <Targeting tabs={tabs} />
          <div className="acts kb-wide"><Submit className="chip primary" pendingText="Reading">Add file</Submit><button type="button" className="chip" onClick={done}>Cancel</button></div>
        </ActionForm>
      )}
      {adding === "link" && (
        <ActionForm action={addKnowledgeLinkAction} className="kb-form" onOk={done}>
          <label className="field kb-wide"><span>Address</span><input type="url" name="url" required placeholder="https://yoursite.com, x.com/you, youtube.com/@you, t.me/channel" /></label>
          <label className="field"><span>Title (optional)</span><input type="text" name="title" maxLength={120} placeholder="Taken from the page" /></label>
          <Targeting tabs={tabs} />
          <label className="field kb-wide"><span>Short description (optional)</span><textarea name="note" rows={2} maxLength={4000} placeholder="What this is and what the AI should know from it. Needed for pages that show no text to a server." /></label>
          <div className="acts kb-wide"><Submit className="chip primary" pendingText="Reading the page">Add link</Submit><button type="button" className="chip" onClick={done}>Cancel</button></div>
        </ActionForm>
      )}
      {adding === "text" && (
        <ActionForm action={addKnowledgeTextAction} className="kb-form" onOk={done}>
          <label className="field"><span>Title</span><input type="text" name="title" required maxLength={120} placeholder="About us, prices, FAQ, how we answer X" /></label>
          <Targeting tabs={tabs} />
          <label className="field kb-wide"><span>Text</span><textarea name="text" rows={6} required minLength={10} maxLength={30000} /></label>
          <div className="acts kb-wide"><Submit className="chip primary">Add text</Submit><button type="button" className="chip" onClick={done}>Cancel</button></div>
        </ActionForm>
      )}

      {items.length === 0 ? (
        <p className="sub kb-empty">No knowledge yet. Add your website, a pitch deck, your CV or a few lines about what you offer, and AI drafts will use it.</p>
      ) : (
        <ul className="kb-list">
          {items.map((k) => (
            <li key={k.id}>
              <div className="kb-row">
                <span className="kb-ic">{ICON[k.kind] ?? ICON.text}</span>
                <div className="kb-txt">
                  <b>{k.title}</b>
                  <span className="sub">
                    {k.source && k.kind === "link" && /^https?:\/\//i.test(k.source) ? <a href={k.source} target="_blank" rel="noopener noreferrer nofollow">{k.source.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}</a> : k.source}
                    {k.source ? " · " : ""}{k.chars.toLocaleString("en-US")} characters
                  </span>
                </div>
                <span className="pill mute">{tabName(k.scope)}</span>
                <span className="pill acc">{USES.find(([v]) => v === k.use)?.[1] ?? "All AI drafts"}</span>
                {canEdit && (
                  <span className="kb-acts">
                    <button type="button" className="chip sm" aria-expanded={editing === k.id} onClick={() => setEditing((x) => (x === k.id ? null : k.id))}>Edit</button>
                    {k.kind === "link" && <ActionForm action={refreshKnowledgeAction}><input type="hidden" name="id" value={k.id} /><Submit className="chip sm icon-btn" pendingText="…" aria-label={`Read ${k.title} again`}><RefreshCw size={14} aria-hidden /></Submit></ActionForm>}
                    <ActionForm action={deleteKnowledgeAction}><input type="hidden" name="id" value={k.id} /><Submit className="chip sm icon-btn danger" pendingText="…" aria-label={`Delete ${k.title}`}><Trash2 size={14} aria-hidden /></Submit></ActionForm>
                  </span>
                )}
              </div>
              {editing === k.id && (
                <ActionForm action={updateKnowledgeAction} className="kb-form" onOk={() => setEditing(null)}>
                  <input type="hidden" name="id" value={k.id} />
                  <label className="field"><span>Title</span><input type="text" name="title" defaultValue={k.title} maxLength={120} /></label>
                  <Targeting tabs={tabs} scope={k.scope} use={k.use} />
                  <div className="acts kb-wide"><Submit className="chip primary">Save</Submit><button type="button" className="chip" onClick={() => setEditing(null)}>Cancel</button></div>
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
