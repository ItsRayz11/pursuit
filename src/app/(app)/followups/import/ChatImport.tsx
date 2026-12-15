"use client";
import { useMemo, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { readChatFile, type ChatFile } from "@/lib/zip-text";
import { newestPart } from "@/lib/followup/chatimport";
import type { ImportRow } from "@/lib/followup/service";
import { Tip } from "@/components/Tip";
import { previewImportAction, saveImportAction } from "./actions";

type LeadOpt = { id: string; name: string; tail: string };
type Item = { key: string; fileName: string; text: string; audio: number; voice: number; row: ImportRow | null; error: string | null; leadId: string; pick: string; on: boolean };

const BATCH = 25;
const MAX_TEXT = 40_000;
const chunks = <T,>(a: T[]) => Array.from({ length: Math.ceil(a.length / BATCH) }, (_, i) => a.slice(i * BATCH, (i + 1) * BATCH));
const day = (d: Date | string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" }) : "");
const span = (r: ImportRow) => (r.firstAt ? (day(r.firstAt) === day(r.lastAt) ? day(r.firstAt) : `${day(r.firstAt)} – ${day(r.lastAt)}`) : "No dates");

export function ChatImport({ leads }: { leads: LeadOpt[] }) {
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState<"" | "read" | "save">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string; details?: string[] } | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // One searchable list for every row. Two leads with the same name and phone ending get a number, so each label is one lead.
  const [labelOf, idOf] = useMemo(() => {
    const byId = new Map<string, string>(), byLabel = new Map<string, string>();
    for (const l of leads) {
      const base = `${l.name}${l.tail ? ` •${l.tail}` : ""}`;
      let text = base;
      for (let n = 2; byLabel.has(text); n++) text = `${base} (${n})`;
      byId.set(l.id, text); byLabel.set(text, l.id);
    }
    return [byId, byLabel];
  }, [leads]);

  async function add(files: FileList | File[]) {
    const list = [...files];
    if (!list.length) return;
    setBusy("read"); setMsg(null);
    try {
      // One file at a time: an export with media can be hundreds of MB, and a phone should hold one in memory, not all of them.
      const read: ChatFile[] = [];
      for (const f of list) read.push(await readChatFile(f).catch(() => ({ fileName: f.name, error: "This file could not be read here. Try Chrome, or export it again." })));
      const fresh: Item[] = read.map((f, i) => ("error" in f
        ? { key: `${Date.now()}-${i}`, fileName: f.fileName, text: "", audio: 0, voice: 0, row: null, error: f.error, leadId: "", pick: "", on: false }
        : { key: `${Date.now()}-${i}`, fileName: f.fileName, text: newestPart(f.text, MAX_TEXT).text, audio: f.audio, voice: (f.text.match(/\(voice note\)/g) ?? []).length, row: null, error: null, leadId: "", pick: "", on: true }));
      const ok = fresh.filter((x) => !x.error);
      for (const part of chunks(ok)) {
        const r = await previewImportAction(part.map((x) => ({ fileName: x.fileName, text: x.text })));
        if (!r.ok) { part.forEach((x) => { x.error = r.error; x.on = false; }); continue; }
        part.forEach((x, i) => {
          x.row = r.data[i];
          x.leadId = r.data[i].leadId ?? "";
          // A lead past the page's list is still shown by name, so a ticked row never has an empty lead box.
          x.pick = labelOf.get(x.leadId) ?? r.data[i].leadName ?? "";
          if (r.data[i].problem && r.data[i].problem !== "Pick a lead") { x.error = r.data[i].problem; x.on = false; }
          // A match by name is a guess worth a look, so it starts unticked; a match by phone is ticked.
          if (!x.leadId || r.data[i].how === "name") x.on = false;
        });
      }
      setItems((old) => [...old, ...fresh]);
    } catch {
      setMsg({ ok: false, text: "The files could not be checked. Check your connection and try again." });
    } finally { setBusy(""); if (input.current) input.current.value = ""; }
  }

  async function save() {
    const go = items.filter((x) => x.on && x.leadId && !x.error);
    if (!go.length) return;
    setBusy("save"); setMsg(null);
    let saved = 0, replaced = 0;
    const skipped: string[] = [];
    try {
      for (const part of chunks(go)) {
        const r = await saveImportAction(part.map((x) => ({ fileName: x.fileName, text: x.text, leadId: x.leadId })));
        if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
        saved += r.data.saved; replaced += r.data.replaced;
        skipped.push(...r.data.skipped.map((s) => `${s.fileName}: ${s.reason}`));
      }
      setItems((old) => old.filter((x) => !go.includes(x) || skipped.some((s) => s.startsWith(`${x.fileName}:`))));
      setMsg({ ok: saved > 0, text: `Saved ${saved}${replaced ? `, replaced ${replaced} older export${replaced === 1 ? "" : "s"}` : ""}${skipped.length ? `, skipped ${skipped.length}` : ""}.`, details: skipped });
    } finally { setBusy(""); }
  }

  const set = (key: string, p: Partial<Item>) => setItems((old) => old.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const ready = items.filter((x) => x.on && x.leadId && !x.error).length;

  return (
    <section className="panel glass">
      <div className="title-tip"><h2>Chats</h2>
        <Tip>In WhatsApp: open the chat › More › Export chat › Without media. Very long chats may be cut by WhatsApp; only the newest part of each chat is kept here.</Tip></div>
      <label className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }}>
        <Upload size={22} aria-hidden="true" />
        <span>{busy === "read" ? "Reading…" : "Drop .txt or .zip exports here, or choose files"}</span>
        <input ref={input} type="file" multiple accept=".txt,.zip" className="sr-only" disabled={!!busy} onChange={(e) => e.target.files && void add(e.target.files)} />
      </label>

      <datalist id="imp-leads">{[...idOf.keys()].map((t) => <option key={t} value={t} />)}</datalist>
      {items.length > 0 && (
        <div className="imp">
          <table>
            <thead><tr><th aria-label="Save"></th><th>File</th><th>Lead</th><th className="num">Messages</th><th>Dates</th><th>Note</th></tr></thead>
            <tbody>
              {items.map((x) => {
                const cand = x.row?.candidates ?? [];
                return (
                  <tr key={x.key}>
                    <td><input type="checkbox" aria-label={`Save ${x.fileName}`} checked={x.on} disabled={!!x.error || !x.leadId} onChange={(e) => set(x.key, { on: e.target.checked })} /></td>
                    <td className="imp-file" title={x.fileName}>{x.fileName}</td>
                    <td>{x.error ? "" : <>
                      <input type="text" className="imp-pick" list="imp-leads" aria-label={`Lead for ${x.fileName}`} placeholder="Search leads" value={x.pick}
                        onChange={(e) => { const id = idOf.get(e.target.value) ?? ""; set(x.key, { pick: e.target.value, leadId: id, on: !!id }); }} />
                      {!x.leadId && cand.length > 0 && <span className="imp-cand">Close: {cand.map((l) => (
                        <button key={l.id} type="button" className="linkish" onClick={() => set(x.key, { pick: labelOf.get(l.id) ?? l.name, leadId: l.id, on: true })}>{labelOf.get(l.id) ?? l.name}</button>))}</span>}
                    </>}</td>
                    <td className="num">{x.row && !x.error ? <><span className="imp-k">Messages </span>{x.row.messages}</> : ""}</td>
                    <td>{x.row && !x.error ? span(x.row) : ""}</td>
                    <td>{x.error ? <span className="err">{x.error}</span>
                      : x.row?.how === "name" && x.leadId === x.row.leadId && !x.on ? <span className="title-tip">Matched by name <Tip>Check this is the right lead, then tick the row to save it.</Tip></span>
                      : x.audio > 0 && x.voice === 0 ? <span className="title-tip">{x.audio} voice note{x.audio === 1 ? "" : "s"} not included <Tip>Only the text of the chat is imported. What was said in voice notes is not part of it.</Tip></span>
                      : x.voice > 0 ? `${x.voice} voice note${x.voice === 1 ? "" : "s"} as text` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {msg && <div role="status"><p className={msg.ok ? "ok-msg" : "err"}>{msg.text}</p>
        {!!msg.details?.length && <ul>{msg.details.map((d) => <li key={d}>{d}</li>)}</ul>}</div>}
      {items.length > 0 && (
        <div className="acts">
          <button className="btn add" disabled={!ready || !!busy} onClick={() => void save()}>{busy === "save" ? "Saving…" : `Save ${ready} chat${ready === 1 ? "" : "s"}`}</button>
          <button className="chip" disabled={!!busy} onClick={() => { setItems([]); setMsg(null); }}>Clear</button>
        </div>
      )}
    </section>
  );
}
