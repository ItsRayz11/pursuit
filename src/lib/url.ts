/**
 * Returns the URL only when it is an http(s) link, otherwise null. Use for every href built from stored data
 * (lead websites, job post links): a "javascript:" or "data:" value must never become a clickable link.
 */
export function safeHref(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const x = new URL(u.trim());
    return x.protocol === "http:" || x.protocol === "https:" ? x.href : null;
  } catch {
    return null;
  }
}

/** For form input: accepts "acme.com" or a full http(s) URL, returns a normalized https URL, "" for empty, or null when invalid. */
export function normalizeWebsiteInput(v: string | undefined | null): string | null {
  const t = (v ?? "").trim();
  if (!t) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^https?:\/\//i.test(t)) return null;
  return safeHref(/^https?:\/\//i.test(t) ? t : `https://${t}`);
}
