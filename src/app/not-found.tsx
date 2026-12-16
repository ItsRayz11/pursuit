import Link from "next/link";
import { PublicNav } from "@/components/PublicFrame";

export default function NotFound() {
  return (
    <div className="land slim">
      <PublicNav bare />
      <main className="lost">
        <p className="lost-code num">404</p>
        <h1>We could not find that page</h1>
        <p className="lede">The link may be old or mistyped. Your leads, applications and follow-ups are safe.</p>
        <div className="cta">
          <Link className="btn big" href="/">Back to Pursuit</Link>
        </div>
      </main>
    </div>
  );
}
