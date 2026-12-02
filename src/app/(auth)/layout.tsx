import Link from "next/link";
import { PursuitMark } from "@/components/Nav";
import { publicStats } from "@/lib/publicstats";
import { shortLocation } from "@/lib/signals/normalize";

export const dynamic = "force-dynamic";

/** Sign-in, sign-up and password pages: the form on the left, what is happening in the feed right now on the right (desktop only). */
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const s = await publicStats();
  const fmt = (n: number) => n.toLocaleString("en-US");
  return (
    <div className="authsplit">
      <div className="authside">
        <Link href="/" className="wordmark"><span className="logo"><PursuitMark /></span>Pursuit</Link>
        {children}
        <p className="legal">By continuing you agree to the <Link href="/terms">terms</Link> and <Link href="/privacy">privacy policy</Link>.</p>
      </div>
      <aside className="authfeed" aria-label="Live hiring feed">
        <div>
          <p className="feedlead">{s.total > 0 ? <><b className="num">{fmt(s.week)}</b> hiring posts in the last 7 days, from <b className="num">{fmt(s.companies)}</b> companies.</> : "Hiring posts from job boards, company career pages and public channels, refreshed through the day."}</p>
          <p className="sub">Each one is a job if you are looking for work, and a lead if you sell to companies that are growing.</p>
        </div>
        {s.latest.length > 0 && (
          <ul className="feedlist">
            {s.latest.slice(0, 5).map((p) => (
              <li key={p.id}><b>{p.title}</b><span>{p.company}{p.location ? `, ${shortLocation(p.location)}` : ""}</span></li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
