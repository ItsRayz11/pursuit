import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { storeSignals, toSignal } from "@/lib/signals/refresh";
import { safeEqual } from "@/lib/tokens";

export const dynamic = "force-dynamic";

const Item = z.object({
  id: z.string().min(1).max(300), title: z.string().min(1).max(500), company: z.string().max(200).default(""),
  location: z.string().max(200).default(""), work_type: z.string().max(40).default(""), description: z.string().max(5000).default(""),
  skills: z.array(z.string().max(60)).max(20).default([]), posted_date: z.string().max(40).default(""),
  source: z.string().min(1).max(60), apply_url: z.string().max(1000).default(""), sector: z.string().max(40).default("general"), salary: z.string().max(100).default(""),
});

/**
 * Accepts job posts from external workers (workers/telegram). Bearer INGEST_SECRET. Up to 1,000 items per call.
 * Items go through the same mapping as the built-in sources (http(s) links only, dates sanity-checked).
 */
export async function POST(req: Request) {
  const secret = process.env.INGEST_SECRET;
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !given || !safeEqual(given, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const p = z.object({ items: z.array(Item).min(1).max(1000) }).safeParse(body);
  if (!p.success) return NextResponse.json({ error: "Expected { items: [...] } with 1 to 1,000 job posts." }, { status: 400 });
  const now = Date.now();
  // One row per (source, externalId), last one wins: Postgres refuses an upsert that touches the same row twice.
  const byKey = new Map<string, NonNullable<ReturnType<typeof toSignal>>>();
  for (const i of p.data.items) { const r = toSignal(i, now); if (r) byKey.set(`${r.source}|${r.externalId}`, r); }
  try {
    const stored = await storeSignals([...byKey.values()]);
    await db.insert(schema.ingestRun).values({
      trigger: "ingest_api", status: "success", stored, finishedAt: new Date(),
      results: [{ source: p.data.items[0].source, found: p.data.items.length, stored, ms: Date.now() - now }],
    });
    return NextResponse.json({ ok: true, received: p.data.items.length, stored });
  } catch (e) {
    console.error("ingest failed", e);
    return NextResponse.json({ error: "Could not store the posts. Nothing was saved; try again." }, { status: 500 });
  }
}
