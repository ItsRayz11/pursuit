import Link from "next/link";

/** Previous / next links that keep the current filters. */
export function Pager({ page, pages, base, params }: { page: number; pages: number; base: string; params: Record<string, string | string[] | undefined> }) {
  if (pages <= 1) return null;
  const href = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) for (const x of Array.isArray(v) ? v : [v]) if (x) q.append(k, x);
    if (p > 1) q.set("page", String(p));
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  return (
    <nav className="pager" aria-label="Pages">
      {page > 1 ? <Link className="chip" href={href(page - 1)} rel="prev">Previous</Link> : <span />}
      <span className="sub num">Page {page} of {pages}</span>
      {page < pages ? <Link className="chip" href={href(page + 1)} rel="next">Next</Link> : <span />}
    </nav>
  );
}
