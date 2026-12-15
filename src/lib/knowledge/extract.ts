import "server-only";
import { inflateRawSync } from "node:zlib";

/** Longest text kept from one source. Enough for a CV, a pitch deck or a product page; prompts take a share of it. */
export const MAX_CHARS = 30_000;
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const FILE_TYPES = ".pdf,.docx,.txt,.md,.csv,.json";

/** Most text a .docx may unzip to, and most pages read from a PDF: a small file must not expand into gigabytes or minutes of work. */
export const MAX_UNZIPPED_BYTES = 40 * 1024 * 1024;
export const MAX_PDF_PAGES = 300;

// Every pattern here is linear: no two quantifiers can match the same characters, so hostile input cannot make them backtrack.
export const tidy = (s: string) => s.replace(/\r/g, "").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_CHARS);

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + b[i + 3] * 0x1000000;

/**
 * Unzips every entry of a .docx with a hard cap on the bytes produced, before mammoth opens it. The cap applies to what
 * inflating really produces, not to the sizes the file declares, so a file that lies about its sizes is still stopped.
 */
export function checkZipSize(b: Uint8Array, limit = MAX_UNZIPPED_BYTES): void {
  const bad = () => new Error("This Word file could not be read. Save it again as .docx, or paste its text.");
  const big = () => new Error("This Word file holds too much to read. Paste the important part as text.");
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw bad();
  // Nothing the file declares is trusted alone. The directory must end exactly where the end record starts (JSZip, which mammoth
  // uses, quietly shifts every offset when it does not), and every record found is checked, whatever count the file claims.
  const count = u16(b, eocd + 10), size = u32(b, eocd + 12), dir = u32(b, eocd + 16);
  if (u16(b, eocd + 4) !== 0 || u16(b, eocd + 6) !== 0 || u16(b, eocd + 8) !== count) throw bad(); // split archives
  if (dir + size !== eocd) throw bad();
  let p = dir, n = 0, left = limit;
  for (; p < eocd; n++) {
    if (n >= 2000) throw big();
    if (p + 46 > eocd || u32(b, p) !== 0x02014b50) throw bad();
    const method = u16(b, p + 10), csize = u32(b, p + 20), usize = u32(b, p + 24), local = u32(b, p + 42);
    p += 46 + u16(b, p + 28) + u16(b, p + 30) + u16(b, p + 32);
    if (csize === 0xffffffff || usize === 0xffffffff) throw big(); // ZIP64: never needed by a real CV or deck
    if (local + 30 > b.length || u32(b, local) !== 0x04034b50) throw bad();
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    if (start + csize > b.length) throw bad();
    let produced: number;
    if (method === 0) produced = csize;
    else if (method === 8) {
      try { produced = inflateRawSync(b.subarray(start, start + csize), { maxOutputLength: left + 1 }).length; }
      catch (e) { if (e instanceof RangeError) throw big(); throw bad(); }
    } else throw bad();
    left -= produced;
    if (left < 0) throw big();
  }
  if (p !== eocd || n !== count) throw bad();
}

/** Plain text from an uploaded file. Throws a message fit to show the person when the file cannot be read. */
export async function textFromFile(name: string, bytes: Uint8Array): Promise<string> {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`This PDF has over ${MAX_PDF_PAGES} pages. Upload the part that matters, or paste it as text.`);
    const { text } = await extractText(pdf, { mergePages: true });
    const out = tidy(Array.isArray(text) ? text.join("\n") : text);
    if (!out) throw new Error("This PDF has no text to read (it may be scanned images). Paste its text instead.");
    return out;
  }
  if (ext === "docx") {
    checkZipSize(bytes);
    const mammoth = await import("mammoth");
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return tidy(value);
  }
  if (["txt", "md", "csv", "json"].includes(ext)) return tidy(new TextDecoder("utf-8", { fatal: false }).decode(bytes));
  throw new Error("Use a PDF, Word (.docx), text, Markdown, CSV or JSON file.");
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const decode = (s: string) => s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,8});/g, (m, e: string) => {
  if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});

/** The tags named `tag` (lower case), as raw "<tag ...>" strings: found with indexOf, so the cost stays linear in the page. */
function tags(html: string, lower: string, tag: string): string[] {
  const out: string[] = [];
  let i = lower.indexOf(`<${tag}`);
  while (i >= 0 && out.length < 200) {
    const end = lower.indexOf(">", i);
    if (end < 0) break;
    if (end - i < 4000) out.push(html.slice(i, end + 1));
    i = lower.indexOf(`<${tag}`, end + 1); // past this tag's ">", so no stretch of the page is searched twice
  }
  return out;
}
const attrs = (tag: string) => {
  const a: Record<string, string> = {};
  for (const m of tag.matchAll(/(?<![a-zA-Z:-])([a-zA-Z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[m[1].toLowerCase()] = m[2] ?? m[3];
  return a;
};
const meta = (metas: Record<string, string>[], name: string) => metas.find((a) => (a.name ?? a.property)?.toLowerCase() === name)?.content;

/** Removes each dropped element and everything inside it, in one pass. An element never closed drops the rest of the page. */
function dropBlocks(html: string, lower: string): string {
  let out = "", at = 0;
  for (const m of lower.matchAll(/<(script|style|noscript|svg|template|iframe|nav|footer|header)\b/g)) {
    if (m.index < at) continue; // inside a block already removed
    out += html.slice(at, m.index) + " ";
    const close = lower.indexOf(`</${m[1]}`, m.index);
    if (close < 0) return out;
    const gt = lower.indexOf(">", close);
    at = gt < 0 ? html.length : gt + 1;
  }
  return out + html.slice(at);
}

/** A page's title, description and readable text. Scripts, styles and navigation chrome are dropped. */
export function textFromHtml(html: string): { title: string; text: string } {
  // ASCII only, so every index in `lower` is the same position in `html` (full toLowerCase can change the length).
  const lower = html.replace(/[A-Z]+/g, (c) => c.toLowerCase());
  const t0 = lower.indexOf("<title"), t1 = t0 >= 0 ? lower.indexOf(">", t0) : -1, t2 = t1 >= 0 ? lower.indexOf("</title", t1) : -1;
  const metas = tags(html, lower, "meta").map(attrs);
  const title = decode((t2 >= 0 ? html.slice(t1 + 1, Math.min(t2, t1 + 1001)) : "") || meta(metas, "og:title") || "").replace(/\s+/g, " ").trim();
  const desc = decode(meta(metas, "description") ?? meta(metas, "og:description") ?? "").trim();
  const body = dropBlocks(html, lower)
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^<>]*>/g, " ");
  return { title: title.slice(0, 200), text: tidy([desc, decode(body)].filter(Boolean).join("\n\n")) };
}
