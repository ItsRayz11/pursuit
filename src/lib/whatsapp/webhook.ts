import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Meta signs every webhook body with the app secret (header X-Hub-Signature-256: "sha256=<hex>").
 * Anything without a valid signature is rejected, so nobody else can post fake messages.
 */
export function validSignature(raw: string, header: string | null, secret: string | undefined): boolean {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const got = Buffer.from(header.slice(7), "hex");
  const want = createHmac("sha256", secret).update(raw, "utf8").digest();
  return got.length === want.length && timingSafeEqual(got, want);
}

/** What Pursuit needs from one webhook, flattened. Everything else Meta sends is ignored. */
export type WaEvent =
  /** history: a past chat from the phone app, imported once after connecting. It is stored, but changes nothing on the lead. */
  | { kind: "in"; phoneNumberId: string; peer: string; waId: string; at: Date; type: string; text: string | null; history?: boolean }
  | { kind: "out"; phoneNumberId: string; peer: string; waId: string; at: Date; type: string; text: string | null; history?: boolean }
  | { kind: "status"; phoneNumberId: string; waId: string; status: string; error: string | null }
  | { kind: "removed"; wabaId: string };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const when = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date(); };

/** The readable part of a message. Media has no text unless it has a caption; Pursuit then shows its type. */
function textOf(m: Obj, type: string): string | null {
  if (type === "text") return str(obj(m.text).body);
  if (type === "button") return str(obj(m.button).text);
  if (type === "interactive") { const i = obj(m.interactive); return str(obj(i.button_reply).title) ?? str(obj(i.list_reply).title); }
  return str(obj(m[type]).caption);
}

function message(m: Obj, kind: "in" | "out", phoneNumberId: string): WaEvent | null {
  const waId = str(m.id);
  const peer = str(kind === "in" ? m.from : m.to);
  const type = str(m.type) ?? "unknown";
  if (!waId || !peer || type === "reaction" || type === "system" || type === "unsupported") return null;
  return { kind, phoneNumberId, peer: peer.replace(/\D/g, ""), waId, at: when(m.timestamp), type, text: textOf(m, type)?.slice(0, 4000) ?? null };
}

export function parseWebhook(body: unknown): WaEvent[] {
  const b = obj(body);
  if (b.object !== "whatsapp_business_account") return [];
  const out: WaEvent[] = [];
  for (const e of arr(b.entry)) for (const ch of arr(obj(e).changes)) {
    const c = obj(ch), v = obj(c.value);
    const phoneNumberId = str(obj(v.metadata).phone_number_id);
    if (c.field === "account_update") {
      const wabaId = str(obj(v.waba_info).waba_id);
      if (v.event === "PARTNER_REMOVED" && wabaId) out.push({ kind: "removed", wabaId });
      continue;
    }
    if (!phoneNumberId) continue;
    if (c.field === "messages") {
      for (const m of arr(v.messages)) { const ev = message(obj(m), "in", phoneNumberId); if (ev) out.push(ev); }
      for (const s of arr(v.statuses)) {
        const st = obj(s), waId = str(st.id), status = str(st.status);
        if (!waId || !status) continue;
        const err = obj(arr(st.errors)[0]);
        out.push({ kind: "status", phoneNumberId, waId, status, error: status === "failed" ? (str(err.title) ?? str(err.message) ?? "Failed")?.slice(0, 200) ?? null : null });
      }
    } else if (c.field === "history") {
      for (const h of arr(v.history)) for (const th of arr(obj(h).threads)) {
        const t = obj(th), lead = str(t.id)?.replace(/\D/g, "");
        if (!lead) continue;
        for (const m of arr(t.messages)) {
          const mo = obj(m), from = str(mo.from)?.replace(/\D/g, "");
          const kind = from === lead ? "in" : "out";
          const ev = message({ ...mo, to: lead, from: from ?? "" }, kind, phoneNumberId);
          if (ev && (ev.kind === "in" || ev.kind === "out") && ev.type !== "media_placeholder") out.push({ ...ev, peer: lead, history: true });
        }
      }
    } else if (c.field === "smb_message_echoes") {
      for (const m of arr(v.message_echoes)) { const ev = message(obj(m), "out", phoneNumberId); if (ev) out.push(ev); }
    }
  }
  return out;
}

/** A lead asking us to stop. Only a short message that is nothing but the request counts, so "don't stop" or a long chat never does. */
export function isStop(text: string | null): boolean {
  if (!text) return false;
  const t = text.trim().toLowerCase().replace(/[.!\s]+$/g, "");
  return t.length <= 40 && /^(stop|unsubscribe|band karo|bnd kro|band kar do|mat bhejo|message mat karo|msg mat karo|no more messages)$/.test(t);
}
