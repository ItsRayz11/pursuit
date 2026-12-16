"use client";
import { useState } from "react";
import type { PublicPost } from "@/lib/publicstats";

type Lens = "job" | "lead";

/** What a growing team usually buys around a given kind of hire. Deliberately broad: it is a prompt for the reader, not a claim. */
function leadAngle(p: PublicPost): string {
  const t = `${p.title} ${p.sector ?? ""}`.toLowerCase();
  if (/market|growth|community|content|social|kol|seo/.test(t)) return "Building a marketing team: agencies, KOLs, content and community services.";
  if (/design|ux|ui|brand/.test(t)) return "Investing in product and brand: design studios, research, freelance designers.";
  if (/sales|account|business development|bd|partnership/.test(t)) return "Growing revenue: lead lists, outreach tooling, sales training.";
  if (/engineer|developer|solidity|rust|backend|frontend|devops|data|security/.test(t)) return "Scaling engineering: recruiting, audits, dev tooling, contract developers.";
  if (/recruit|talent|people|hr/.test(t)) return "Hiring at volume: recruiting partners, payroll and HR tools.";
  return "Expanding the team: a reason to reach out this week.";
}
function jobAngle(p: PublicPost): string {
  return p.location || "Location not listed";
}

/** The hero's product window: today's real hiring posts, read as jobs or as leads. The switch slides between the two readings. */
export function FeedReader({ posts, ago }: { posts: PublicPost[]; ago: Record<string, string> }) {
  const [lens, setLens] = useState<Lens>("job");
  return (
    <div className="reader" data-lens={lens}>
      <div className="reader-bar">
        <span className="reader-title"><i className="live" aria-hidden />Hiring feed</span>
        <span className="reader-meta">Updated all day</span>
      </div>
      <div className="reader-head">
        <p id="lens-label">Read each post as</p>
        <div className="lens" role="radiogroup" aria-labelledby="lens-label">
          <span className="lens-pill" aria-hidden />
          {(["job", "lead"] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={lens === l} className={lens === l ? "on" : ""} data-lens={l} onClick={() => setLens(l)}>
              {l === "job" ? "a job for me" : "a lead for me"}
            </button>
          ))}
        </div>
      </div>
      <p className="reader-note">{lens === "job" ? "Save any post: tailored CV, cover letter and a follow-up\u00a0reminder." : "Each hiring company is a reason to reach\u00a0out."}</p>
      <ol className="posts" aria-live="polite">
        {posts.map((p, i) => (
          <li key={p.id} style={{ "--i": i } as React.CSSProperties}>
            <div className="post-top"><b>{p.title}</b><time className="num">{ago[p.id]}</time></div>
            <span className="post-co">{p.company}</span>
            <p key={lens}>{lens === "job" ? jobAngle(p) : leadAngle(p)}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
