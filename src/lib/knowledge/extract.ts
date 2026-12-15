import "server-only";

/** Longest text kept from one source. Enough for a CV, a pitch deck or a product page; prompts take a share of it. */
export const MAX_CHARS = 30_000;
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const FILE_TYPES = ".pdf,.docx,.txt,.md,.csv,.json";

export const tidy = (s: string) => s.replace(/\r/g, "").replace(/[ \t\f\v]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim().slice(0, MAX_CHARS);

/** Plain text from an uploaded file. Throws a message fit to show the person when the file cannot be read. */
export async function textFromFile(name: string, bytes: Uint8Array): Promise<string> {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    const out = tidy(Array.isArray(text) ? text.join("\n") : text);
    if (!out) throw new Error("This PDF has no text to read (it may be scanned images). Paste its text instead.");
    return out;
  }
  if (ext === "docx") {
    const mammoth = await import("mammoth");
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return tidy(value);
  }
  if (["txt", "md", "csv", "json"].includes(ext)) return tidy(new TextDecoder("utf-8", { fatal: false }).decode(bytes));
  throw new Error("Use a PDF, Word (.docx), text, Markdown, CSV or JSON file.");
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
  if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
const meta = (html: string, name: string) =>
  html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i"))?.[1]
  ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${name}["']`, "i"))?.[1];

/** A page's title, description and readable text. Scripts, styles and navigation chrome are dropped. */
export function textFromHtml(html: string): { title: string; text: string } {
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? meta(html, "og:title") ?? "").trim();
  const desc = decode(meta(html, "description") ?? meta(html, "og:description") ?? "").trim();
  const body = html
    .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|footer|header)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return { title: title.slice(0, 200), text: tidy([desc, decode(body)].filter(Boolean).join("\n\n")) };
}
