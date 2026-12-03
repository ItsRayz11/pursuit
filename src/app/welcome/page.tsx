import type { Metadata } from "next";
import Link from "next/link";
import { PursuitMark } from "@/components/Nav";
import { ago, publicStats } from "@/lib/publicstats";
import { FeedReader } from "./FeedReader";
import { requestNow } from "@/lib/time";

export const revalidate = 600;
export const metadata: Metadata = {
  title: { absolute: "Pursuit: find work, find clients, never miss a follow-up" },
  description: "Pursuit reads job boards and company career pages all day. Each hiring post becomes your next application or your next lead, with follow-up reminders either way.",
};

const fmt = (n: number) => n.toLocaleString("en-US");

export default async function Welcome() {
  const s = await publicStats();
  const now = requestNow();
  const agoMap = Object.fromEntries(s.latest.map((p) => [p.id, ago(p.postedAt, now)]));
  return (
    <div className="land">
      <header className="land-nav">
        <Link href="/" className="wordmark"><span className="logo"><PursuitMark /></span>Pursuit</Link>
        <nav aria-label="Account"><Link href="/login">Sign in</Link><Link className="btn" href="/register">Sign up free</Link></nav>
      </header>

      <main className="land-main">

      <section className="hero">
        <div className="hero-copy">
          <h1>Every hiring post is two opportunities.</h1>
          <p className="lede">
            Pursuit reads job boards, company career pages and public hiring channels through the day.
            If you are looking for work, each post is your next application. If you sell to growing companies, it is your next lead.
            Either way, Pursuit tells you when to follow up.
          </p>
          <div className="cta"><Link className="btn big" href="/register">Start free</Link><Link className="chip" href="/login">I have an account</Link></div>
          {s.total > 0 && (
            <dl className="facts">
              <div><dt>Posts in the last 7 days</dt><dd className="num">{fmt(s.week)}</dd></div>
              <div><dt>Companies hiring</dt><dd className="num">{fmt(s.companies)}</dd></div>
              <div><dt>Sources read</dt><dd className="num">{fmt(s.sources)}</dd></div>
            </dl>
          )}
        </div>
        {s.latest.length > 0 ? <FeedReader posts={s.latest.slice(0, 6)} ago={agoMap} /> : (
          <div className="reader glass empty">The live feed fills in after the first refresh.</div>
        )}
      </section>

      <section className="sides" aria-label="What you can do">
        <div className="side-card" data-mode="work">
          <h2>Looking for work</h2>
          <ul>
            <li><b>One feed, many boards.</b> Remote boards, Web3 boards and company career pages, deduplicated and searchable by role, sector and work type.</li>
            <li><b>An application tracker that nags you.</b> Saved, applied, interviewing, offer. Pursuit schedules the nudge after you apply so a quiet recruiter is not the end of it.</li>
            <li><b>Apply kit.</b> From any saved job: a CV and cover letter written from your real profile for that post, plus an ATS check of the match.</li>
          </ul>
        </div>
        <div className="side-card" data-mode="clients">
          <h2>Looking for clients</h2>
          <ul>
            <li><b>Companies that are growing right now.</b> Grouped by company with how many roles are open, scored on intent, freshness and fit.</li>
            <li><b>A follow-up engine built for teams.</b> First contact, 24 hours, 48 hours, final attempt. Overdue work escalates to a manager instead of disappearing.</li>
            <li><b>Your existing lists too.</b> Upload a CSV or Excel export, map the columns once, and every row joins the same schedule.</li>
          </ul>
        </div>
      </section>

      <section className="sequence" aria-labelledby="seq-h">
        <h2 id="seq-h">The part most people skip</h2>
        <p className="lede">Most replies come after the second or third message. Pursuit keeps the schedule, so you only have to show up.</p>
        <ol className="steps-line">
          <li><b>Day 0</b><span>You apply or make first contact</span></li>
          <li><b>Day 1</b><span>Reminder to follow up</span></li>
          <li><b>Day 2</b><span>Second follow-up</span></li>
          <li><b>Final</b><span>Last attempt, then a clear outcome</span></li>
        </ol>
      </section>

      <section className="plain" aria-label="How it runs">
        <div><h3>No connections needed</h3><p>Use it with nothing connected: add records by hand or upload a file. Google Sheets sync is there for teams that want it.</p></div>
        <div><h3>Your AI key or ours</h3><p>Writing tools work on a shared daily allowance. Add your own Anthropic, OpenAI or Google key for unlimited use; it is encrypted at rest.</p></div>
        <div><h3>Teams and solo</h3><p>Invite teammates with roles (admin, manager, member, viewer), or keep a private workspace just for your job search.</p></div>
      </section>

      </main>

      <footer className="land-foot">
        <span>Pursuit</span>
        <nav aria-label="Legal"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/login">Sign in</Link></nav>
      </footer>
    </div>
  );
}
