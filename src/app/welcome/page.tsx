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
          <p className="lede">Pursuit reads hiring posts all day. Each one is your next job or your next lead, and Pursuit reminds you to follow up.</p>
          <div className="cta"><Link className="btn big" href="/register">Start free</Link><Link className="chip" href="/login">I have an account</Link></div>
          {s.total > 0 && (
            <p className="facts-line"><b className="num">{fmt(s.week)}</b> posts this week from <b className="num">{fmt(s.sources)}</b> sources</p>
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
            <li><b>One feed, many boards.</b> Remote, Web3 and company boards, without duplicates.</li>
            <li><b>A tracker that reminds you.</b> After you apply, Pursuit schedules the follow-up.</li>
            <li><b>Apply kit.</b> A CV and cover letter for each job, from your real profile.</li>
          </ul>
        </div>
        <div className="side-card" data-mode="clients">
          <h2>Looking for clients</h2>
          <ul>
            <li><b>Companies growing right now.</b> Ranked by open roles, freshness and fit.</li>
            <li><b>Follow-ups for teams.</b> Overdue work goes to a manager, not into a gap.</li>
            <li><b>Your own lists too.</b> Upload a CSV or Excel file and map the columns once.</li>
          </ul>
        </div>
      </section>

      <section className="sequence" aria-labelledby="seq-h">
        <h2 id="seq-h">The part most people skip</h2>
        <p className="lede">Replies often come after the second message. Pursuit keeps the schedule.</p>
        <ol className="steps-line">
          <li><b>Day 0</b><span>You apply or make first contact</span></li>
          <li><b>Day 1</b><span>Reminder to follow up</span></li>
          <li><b>Day 2</b><span>Second follow-up</span></li>
          <li><b>Final</b><span>Last attempt, then a clear outcome</span></li>
        </ol>
      </section>

      <section className="plain" aria-label="How it runs">
        <div><h3>No connections needed</h3><p>Add records by hand or upload a file. Google Sheets sync is optional.</p></div>
        <div><h3>Your AI key or ours</h3><p>Free daily allowance, or add your own key for unlimited use.</p></div>
        <div><h3>Teams and solo</h3><p>Invite teammates with roles, or keep a private workspace.</p></div>
      </section>

      </main>

      <footer className="land-foot">
        <span>Pursuit</span>
        <nav aria-label="Legal"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/login">Sign in</Link></nav>
      </footer>
    </div>
  );
}
