import { NextResponse } from "next/server";
import { getCtx } from "@/lib/session";
import { SEGS, listLeads, withKind, type Seg } from "@/lib/leads";
import { outcomeLabel, statusLabel } from "@/lib/labels";

export const dynamic = "force-dynamic";

/** Formula injection guard: a cell starting with = + - @ would run as a formula when the CSV is opened in a spreadsheet. */
const cell = (v: unknown) => {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(req: Request) {
  const base = await getCtx();
  if (!base) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  const u = new URL(req.url);
  const kind = u.searchParams.get("kind") === "application" ? "application" : "client";
  const c = withKind(base, kind);
  const segQ = u.searchParams.get("seg") ?? "all";
  const seg = (SEGS.some(([k]) => k === segQ) ? segQ : "all") as Seg;
  const rows = await listLeads(c, seg, u.searchParams.get("q") ?? "", u.searchParams.get("tab") ?? "", 50_000);
  const head = ["Name", "Company", "Role", "Email", "Phone", "Location", "Stage", "Outcome", "Next follow-up", "Owner", "Score", "Tier", "Source", "Added"];
  const lines = [head.join(","), ...rows.map((r) => [
    r.name, r.company, r.title, r.email, r.phone, r.location, statusLabel(kind, r.status), r.outcome ? outcomeLabel(kind, r.outcome) : "",
    r.nextFollowUpAt, r.owner, r.score, r.tier, r.source, r.acquiredAt,
  ].map(cell).join(","))];
  const name = `pursuit-${kind === "application" ? "applications" : "leads"}-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse("﻿" + lines.join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
