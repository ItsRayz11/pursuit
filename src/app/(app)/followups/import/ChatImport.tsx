"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { Upload } from "lucide-react";
import { readChatFile, type ChatFile } from "@/lib/zip-text";
import { newestPart } from "@/lib/followup/chatimport";
import type { ImportRow } from "@/lib/followup/service";
import { Tip } from "@/components/Tip";
import { previewImportAction, saveImportAction } from "./actions";

type LeadOpt = { id: string; name: string; tail: string };
type Item = { key: string; fileName: string; text: string; audio: number; voice: number; row: ImportRow | null; error: string | null; leadId: string; on: boolean };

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
  const label = (l: LeadOpt) => `${l.name}${l.tail ? ` •${l.tail}` : ""}`;

  async function add(files: FileList | File[]) {
    const list = [...files];
    if (!list.length) return;
    setBusy("read"); setMsg(null);
    try {
      const read: ChatFile[] = await Promise.all(list.map((f) => readChatFile(f)));
      const fresh: Item[] = read.map((f, i) => ("error" in f
        ? { key: `${Date.now()}-${i}`, fileName: f.fileName, text: "", audio: 0, voice: 0, row: null, error: f.error, leadId: "", on: false }
        : { key: `${Date.now()}-${i}`, fileName: f.fileName, text: newestPart(f.text, MAX_TEXT).text, audio: f.audio, voice: (f.text.match(/\(voice note\)/g) ?? []).length, row: null, error: null, leadId: "", on: true }));
      const ok = fresh.filter((x) => !x.error);
      for (const part of chunks(ok)) {
        const r = await previewImportAction(part.map((x) => ({ fileName: x.fileName, text: x.text })));
        if (!r.ok) { part.forEach((x) => { x.error = r.error; x.on = false; }); continue; }
        part.forEach((x, i) => {
          x.row = r.data[i];
          x.leadId = r.data[i].leadId ?? "";
          if (r.data[i].problem && r.data[i].problem !== "Pick a lead") { x.error = r.data[i].problem; x.on = false; }
          if (!x.leadId) x.on = false;
        });
      }
      setItems((old) => [...old, ...fresh]);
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
        <Tip>In WhatsApp: open the chat › More › Export chat › Without media. Choose Include media only if you will transcribe voice notes first (scripts/transcribe in the Pursuit code). Very long chats may be cut by WhatsApp; only the newest part of each chat is kept here.</Tip></div>
      <label className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }}>
        <Upload size={22} aria-hidden="true" />
        <span>{busy === "read" ? "Reading…" : "Drop .txt or .zip exports here, or choose files"}</span>
        <input ref={input} type="file" multiple accept=".txt,.zip" className="sr-only" disabled={!!busy} onChange={(e) => e.target.files && void add(e.target.files)} />
      </label>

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
                    <td>{x.error ? "" : x.row?.how && x.leadId === x.row.leadId
                      ? <Link href={`/leads/${x.leadId}`}>{x.row.leadName}</Link>
                      : <select aria-label={`Lead for ${x.fileName}`} value={x.leadId} onChange={(e) => set(x.key, { leadId: e.target.value, on: !!e.target.value })}>
                          <option value="">Pick a lead</option>
                          {cand.length > 0 && <optgroup label="Close matches">{cand.map((l) => { const o = leads.find((y) => y.id === l.id); return <option key={l.id} value={l.id}>{o ? label(o) : l.name}</option>; })}</optgroup>}
                          <optgroup label="All leads">{leads.map((l) => <option key={l.id} value={l.id}>{label(l)}</option>)}</optgroup>
                        </select>}</td>
                    <td className="num">{x.row && !x.error ? <><span className="imp-k">Messages </span>{x.row.messages}</> : ""}</td>
                    <td>{x.row && !x.error ? span(x.row) : ""}</td>
                    <td>{x.error ? <span className="err">{x.error}</span>
                      : x.audio > 0 && x.voice === 0 ? <span className="title-tip">{x.audio} voice note{x.audio === 1 ? "" : "s"} not transcribed <Tip>Their words are not in this chat. Run the transcriber on the export first, then upload the .with-voice.txt file it makes.</Tip></span>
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
