import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, Sparkles } from "lucide-react";
import { requireCtx } from "@/lib/session";
import { getSignal, savedSignalIds } from "@/lib/signals/query";
import { ago } from "@/lib/publicstats";
import { safeHref } from "@/lib/url";
import { SaveButton } from "@/components/SaveButton";
import { saveJobAction } from "../actions";
import { jobSnippet, shortLocation } from "@/lib/signals/normalize";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const s = await getSignal((await params).id);
  return { title: s ? `${s.title} at ${s.company}` : "Job" };
}

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const c = await requireCtx();
  const s = await getSignal((await params).id);
  if (!s) notFound();
  const saved = (await savedSignalIds(c.workspaceId, "application", [s.id])).has(s.id);
  return (
    <>
      <header className="top">
        <div><h1>{s.title}</h1><p>{s.company}{s.location ? `, ${shortLocation(s.location)}` : ""}</p></div>
        <Link className="chip" href="/jobs">Back to jobs</Link>
      </header>
      <section className="panel glass">
        <div className="chips">
          <SaveButton action={saveJobAction.bind(null, s.id)} label="Save as application" doneLabel="Saved" saved={saved} savedHref="/applications" />
          <Link className="chip" href={`/documents/new?job=${s.id}`}><Sparkles size={16} aria-hidden />Apply kit</Link>
          {safeHref(s.url) && <a className="chip" href={safeHref(s.url)!} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink size={16} aria-hidden />Open original post</a>}
        </div>
        <dl className="kv">
          <dt>Source</dt><dd>{s.source}</dd>
          <dt>Posted</dt><dd>{s.postedAt ? ago(s.postedAt.toISOString()) : "Date not given by the source"}</dd>
          {s.workType && <><dt>Work type</dt><dd style={{ textTransform: "capitalize" }}>{s.workType}</dd></>}
          {s.salary && <><dt>Pay</dt><dd>{s.salary}</dd></>}
          {s.sector && <><dt>Field</dt><dd style={{ textTransform: "capitalize" }}>{s.sector}</dd></>}
          {s.skills.length > 0 && <><dt>Skills</dt><dd>{s.skills.join(", ")}</dd></>}
        </dl>
      </section>
      <section className="panel glass">
        <h2>Description</h2>
        {jobSnippet(s.description) ? <p className="prose">{jobSnippet(s.description)}</p> : <p className="sub">The source only gives a short listing. Open the original post for the full description.</p>}
      </section>
    </>
  );
}
