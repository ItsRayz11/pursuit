/**
 * Reads the chat text out of a WhatsApp "Export chat" file in the browser, so photos and voice notes are never uploaded.
 * A .txt is read as it is; a .zip is opened through its central directory and only the chat entry is unpacked.
 */
export type ChatFile = { fileName: string; text: string; audio: number } | { fileName: string; error: string };

export const MAX_CHAT_BYTES = 5_000_000;
const NOT_CHAT = "Not a WhatsApp chat export";
const TOO_BIG = "Chat file too large";
const AUDIO = /\.(opus|m4a|ogg|mp3)$/i;

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + b[i + 3] * 0x1000000;

type Entry = { name: string; method: number; csize: number; local: number };

function entries(b: Uint8Array): Entry[] | null {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const out: Entry[] = [];
  const names = new TextDecoder();
  for (let p = u32(b, eocd + 16), n = 0; p < eocd && n < 100_000; n++) {
    if (p + 46 > eocd || u32(b, p) !== 0x02014b50) return null;
    const len = u16(b, p + 28);
    out.push({ name: names.decode(b.subarray(p + 46, p + 46 + len)), method: u16(b, p + 10), csize: u32(b, p + 20), local: u32(b, p + 42) });
    p += 46 + len + u16(b, p + 30) + u16(b, p + 32);
  }
  return out;
}

/** Inflates one entry, stopping as soon as it produces more than `MAX_CHAT_BYTES`. */
async function unpack(b: Uint8Array, e: Entry): Promise<Uint8Array | "big" | null> {
  if (e.local + 30 > b.length || u32(b, e.local) !== 0x04034b50) return null;
  const start = e.local + 30 + u16(b, e.local + 26) + u16(b, e.local + 28);
  if (start + e.csize > b.length) return null;
  const body = b.slice(start, start + e.csize);
  if (e.method === 0) return body.length > MAX_CHAT_BYTES ? "big" : body;
  if (e.method !== 8) return null;
  const reader = new Blob([body]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_CHAT_BYTES) { await reader.cancel(); return "big"; }
      parts.push(value);
    }
  } catch { return null; }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export async function readChatFile(file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<ChatFile> {
  const fileName = file.name;
  const ext = fileName.toLowerCase().split(".").pop();
  const text = (b: Uint8Array) => new TextDecoder().decode(b).replace(/^﻿/, "");
  if (ext === "txt") {
    const b = new Uint8Array(await file.arrayBuffer());
    return b.length > MAX_CHAT_BYTES ? { fileName, error: TOO_BIG } : { fileName, text: text(b), audio: 0 };
  }
  if (ext !== "zip") return { fileName, error: NOT_CHAT };
  const b = new Uint8Array(await file.arrayBuffer());
  const all = entries(b);
  const txt = all?.filter((e) => /\.txt$/i.test(e.name) && !e.name.endsWith("/"));
  if (!all || !txt?.length) return { fileName, error: NOT_CHAT };
  const base = (e: Entry) => e.name.replace(/^.*\//, "");
  const pick = txt.find((e) => base(e) === "_chat.txt" || /^WhatsApp Chat/i.test(base(e))) ?? txt[0];
  const got = await unpack(b, pick);
  if (got === "big") return { fileName, error: TOO_BIG };
  if (!got) return { fileName, error: NOT_CHAT };
  return { fileName, text: text(got), audio: all.filter((e) => AUDIO.test(e.name)).length };
}
