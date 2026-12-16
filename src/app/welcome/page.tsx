import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase, Mail, MessageCircle, Phone, Users } from "lucide-react";
import { PublicFoot, PublicNav } from "@/components/PublicFrame";
import { ago, publicStats } from "@/lib/publicstats";
import { FeedReader } from "./FeedReader";
import { PursuitTour } from "./PursuitTour";
import { Reveal } from "./Reveal";
import { requestNow } from "@/lib/time";

export const revalidate = 600;
export const metadata: Metadata = {
  title: { absolute: "Pursuit: find work, find clients, never miss a follow-up" },
  description: "Pursuit reads job boards and company career pages all day. Each hiring post becomes your next application or your next lead, with follow-up reminders either way.",
  alternates: { canonical: "/" },
};

const fmt = (n: number) => n.toLocaleString("en-US");

export default async function Welcome() {
  const s = await publicStats();
  const now = requestNow();
  const agoMap = Object.fromEntries(s.latest.map((p) => [p.id, ago(p.postedAt, now)]));
  return (
    <div className="land">
      <PublicNav />

      <main className="land-main">
        <section className="hero" aria-labelledby="hero-h">
          <div className="hero-copy">
            <h1 id="hero-h">Every hiring post is two opportunities.</h1>
            <p className="lede">Pursuit reads job boards and career pages all day. Take each post as your next job or your next lead, and Pursuit reminds you to follow&nbsp;up.</p>
            <div className="cta">
              <Link className="btn big" href="/register" data-main-action>Sign up free</Link>
              <Link className="txt-link" href="/login">I have an account</Link>
            </div>
            {s.total > 0 && (
              <dl className="tally">
                <div><dt>Posts this week</dt><dd className="num">{fmt(s.week)}</dd></div>
                <div><dt>Companies hiring</dt><dd className="num">{fmt(s.companies)}</dd></div>
                <div><dt>Sources</dt><dd className="num">{fmt(s.sources)}</dd></div>
              </dl>
            )}
          </div>
          {s.latest.length > 0 ? <FeedReader posts={s.latest.slice(0, 6)} ago={agoMap} /> : (
            <div className="reader empty"><p>The live feed fills in after the first refresh.</p></div>
          )}
        </section>

        <section className="sides" aria-labelledby="sides-h">
          <h2 id="sides-h" className="sr-only">Two ways to use Pursuit</h2>
          <article className="way rv" data-mode="work">
            <div className="way-shot" aria-hidden>
              <div className="mini-row">
                <span className="mini-ic"><Briefcase size={16} strokeWidth={1.9} /></span>
                <div className="mini-who"><b>Product Designer</b><span>Northwind Labs · Remote</span></div>
                <span className="pill warn">First nudge · tomorrow</span>
              </div>
              <div className="mini-docs"><span>CV, tailored</span><span>Cover letter</span><span className="on">Applied Mon</span></div>
            </div>
            <h3>Looking for work</h3>
            <ul>
              <li><b>One feed, many boards.</b> Remote, Web3 and company boards, without duplicates.</li>
              <li><b>A CV and cover letter for each job,</b> written from your real profile.</li>
              <li><b>A tracker that reminds you</b> to nudge after you apply.</li>
            </ul>
          </article>
          <article className="way rv" data-mode="clients" style={{ "--d": ".08s" } as React.CSSProperties}>
            <div className="way-shot" aria-hidden>
              <div className="mini-row">
                <span className="mini-ic"><Users size={16} strokeWidth={1.9} /></span>
                <div className="mini-who"><b>Meridian Health</b><span>Hiring 6 roles this week</span></div>
                <span className="pill crit">24H follow-up · 1 h late</span>
              </div>
              <div className="mini-acts"><span><MessageCircle size={15} strokeWidth={1.9} />WhatsApp</span><span><Mail size={15} strokeWidth={1.9} />Email</span><span><Phone size={15} strokeWidth={1.9} />Call</span></div>
            </div>
            <h3>Looking for clients</h3>
            <ul>
              <li><b>Companies growing right now,</b> ranked by open roles, freshness and fit.</li>
              <li><b>Follow-ups for teams.</b> Late work goes to a manager, not into a gap.</li>
              <li><b>Your own lists too.</b> Upload a CSV or Excel file and map the columns once.</li>
            </ul>
          </article>
        </section>

        <section className="pursuit" aria-labelledby="seq-h">
          <div className="pursuit-head rv">
            <h2 id="seq-h">The part most people skip.</h2>
            <p>Replies often come after the second message. Pursuit keeps the schedule for you.</p>
          </div>
          <PursuitTour />
        </section>

        <section className="plain" aria-labelledby="plain-h">
          <h2 id="plain-h" className="sr-only">How it runs</h2>
          <div className="rv"><h3>No connections needed</h3><p>Add records by hand or upload a file. Google Sheets sync is&nbsp;optional.</p></div>
          <div className="rv" style={{ "--d": ".08s" } as React.CSSProperties}><h3>Your AI key or ours</h3><p>A free daily allowance, or your own key for unlimited&nbsp;use.</p></div>
          <div className="rv" style={{ "--d": ".16s" } as React.CSSProperties}><h3>Teams or solo</h3><p>Invite teammates with roles, or keep a private workspace.</p></div>
        </section>

        <section className="closing rv" aria-labelledby="close-h">
          <h2 id="close-h">Start with today&rsquo;s posts.</h2>
          <Link className="btn big" href="/register">Sign up free</Link>
        </section>
      </main>

      <PublicFoot />
      <Reveal />
    </div>
  );
}
