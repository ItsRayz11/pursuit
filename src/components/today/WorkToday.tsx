import Link from "next/link";
import { and, asc, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { AlarmClock, Briefcase, CheckCircle2, Compass, FileText, MessagesSquare, Plus, UserRound } from "lucide-react";
import { db, schema } from "@/db";
import type { Ctx } from "@/lib/session";
import { relTime, scope } from "@/lib/leads";
import { matchingJobs } from "@/lib/signals/query";
import { ago } from "@/lib/publicstats";
import { statusLabel } from "@/lib/labels";
import { TodayHeader } from "./ClientsToday";
import { requestNow } from "@/lib/time";
import { shortLocation } from "@/lib/signals/normalize";

const L = schema.lead;

/** Work mode "Today": follow-ups due on applications, where each application stands, and new jobs that match the profile. */
export async function WorkToday({ c }: { c: Ctx }) {
  const [[m], due, profile, docs] = await Promise.all([
    db.select({
      total: sql<number>`count(*)::int`,
      saved: sql<number>`count(*) filter (where ${L.status} = 'new' and ${L.closedAt} is null)::int`,
      applied: sql<number>`count(*) filter (where ${L.status} = 'contacted' and ${L.closedAt} is null)::int`,
      interviewing: sql<number>`count(*) filter (where ${L.status} in ('interested', 'proposal_sent') and ${L.closedAt} is null)::int`,
      offers: sql<number>`count(*) filter (where ${L.status} = 'converted')::int`,
      overdue: sql<number>`count(*) filter (where ${L.closedAt} is null and ${L.nextFollowUpAt} < now())::int`,
      week: sql<number>`count(*) filter (where ${L.acquiredAt} >= now() - interval '7 days')::int`,
    }).from(L).where(scope(c)),
    db.select({ id: L.id, title: L.title, name: L.name, company: L.company, status: L.status, next: L.nextFollowUpAt }).from(L)
      .where(and(scope(c), isNull(L.closedAt), sql`${L.nextFollowUpAt} is not null and ${L.nextFollowUpAt} < now() + interval '1 day'`))
      .orderBy(asc(L.nextFollowUpAt)).limit(8),
    db.select().from(schema.careerProfile).where(eq(schema.careerProfile.userId, c.userId)).then((r) => r[0]),
    db.select({ id: schema.document.id, title: schema.document.title, kind: schema.document.kind, at: schema.document.createdAt }).from(schema.document)
      .where(and(eq(schema.document.userId, c.userId), eq(schema.document.workspaceId, c.workspaceId), gte(schema.document.createdAt, sql`now() - interval '30 days'`)))
      .orderBy(desc(schema.document.createdAt)).limit(4),
  ]);
  const data = (profile?.data ?? {}) as { profile?: { full_name?: string; target_role?: string }; skills?: { name: string }[] };
  const keywords = [...(profile?.targetKeywords ?? []), data.profile?.target_role ?? "", ...(data.skills ?? []).slice(0, 6).map((s) => s.name)].filter(Boolean);
  const jobs = await matchingJobs(keywords, 6);
  const hasProfile = Boolean(data.profile?.full_name);
  const now = requestNow();
  const fresh = m.total === 0;

  return (
    <>
      <TodayHeader c={c}>
        <Link className="chip" href="/jobs"><Compass size={18} aria-hidden /> Browse jobs</Link>
        <Link className="btn add" href="/applications/new"><Plus size={18} aria-hidden /> Add application</Link>
      </TodayHeader>

      {fresh && (
        <section className="panel glass">
          <h2>Three steps to a steady job search</h2>
          <ul className="startlist">
            <li className={hasProfile ? "done" : ""}><UserRound size={20} aria-hidden /><div><b>Fill in your career profile</b><p>Your experience and skills, once. Every CV, cover letter and job match uses it.</p><Link className="chip primary" href="/profile">{hasProfile ? "Review profile" : "Start profile"}</Link></div></li>
            <li><Compass size={20} aria-hidden /><div><b>Save jobs worth applying to</b><p>Each saved job becomes an application with a reminder to apply and to follow up.</p><Link className="chip" href="/jobs">Browse jobs</Link></div></li>
            <li><FileText size={20} aria-hidden /><div><b>Use the apply kit</b><p>A CV and cover letter tailored to the post, plus an ATS match check.</p><Link className="chip" href="/documents/new">Open the apply kit</Link></div></li>
          </ul>
        </section>
      )}

      {!fresh && (
        <section className="metrics" aria-label="Your applications">
          <Link href="/followups?view=overdue" className="metric tone-red"><span className="m-ic"><AlarmClock size={22} /></span><span className="m-body"><span className="label">Follow-ups overdue</span><span className="v num">{m.overdue}</span><span className="s">{m.overdue ? "Nudge them today" : "All clear"}</span></span></Link>
          <Link href="/applications?seg=applied" className="metric tone-blue"><span className="m-ic"><Briefcase size={22} /></span><span className="m-body"><span className="label">Applied, waiting</span><span className="v num">{m.applied}</span><span className="s">{m.saved} saved, not applied yet</span></span></Link>
          <Link href="/applications?seg=interested" className="metric tone-purple"><span className="m-ic"><MessagesSquare size={22} /></span><span className="m-body"><span className="label">Interviewing</span><span className="v num">{m.interviewing}</span><span className="s">Including final rounds</span></span></Link>
          <Link href="/applications?seg=converted" className="metric tone-green"><span className="m-ic"><CheckCircle2 size={22} /></span><span className="m-body"><span className="label">Offers</span><span className="v num">{m.offers}</span><span className="s">{m.week} saved this week</span></span></Link>
        </section>
      )}

      <div className="todaygrid">
        <section className="panel glass">
          <div className="panel-head"><h2>Follow up next</h2><Link className="sub" href="/followups">All follow-ups</Link></div>
          {due.length === 0 ? <p className="sub">Nothing due in the next 24 hours.</p> : (
            <ul className="list">{due.map((d) => (
              <li key={d.id}>
                <div><Link href={`/leads/${d.id}`}>{d.title || d.name}</Link><span className="sub">{d.company} · {statusLabel("application", d.status)}</span></div>
                <span className={`pill ${d.next && d.next.getTime() < now ? "crit" : "acc"}`}>{relTime(d.next, now)}</span>
              </li>
            ))}</ul>
          )}
        </section>

        <section className="panel glass">
          <div className="panel-head"><h2>New jobs for you</h2><Link className="sub" href="/jobs">All jobs</Link></div>
          {keywords.length === 0 ? <p className="sub">Add a target role and skills to your <Link href="/profile">career profile</Link> to see matches here.</p>
            : jobs.length === 0 ? <p className="sub">No new matches in the last 14 days for {keywords.slice(0, 3).join(", ")}.</p> : (
            <ul className="list">{jobs.map((j) => (
              <li key={j.id}>
                <div><Link href={`/jobs/${j.id}`}>{j.title}</Link><span className="sub">{j.company}{j.location ? `, ${shortLocation(j.location)}` : ""}</span></div>
                <span className="sub num">{ago((j.postedAt ?? j.firstSeenAt).toISOString(), now)}</span>
              </li>
            ))}</ul>
          )}
          {docs.length > 0 && (
            <>
              <h2 style={{ marginTop: 12 }}>Recent documents</h2>
              <ul className="list">{docs.map((d) => <li key={d.id}><Link href={`/documents/${d.id}`}>{d.title}</Link><span className="sub">{ago(d.at.toISOString(), now)}</span></li>)}</ul>
            </>
          )}
        </section>
      </div>
    </>
  );
}
