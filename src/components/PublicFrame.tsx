import Link from "next/link";
import { PursuitMark } from "@/components/Nav";
import { requestNow } from "@/lib/time";

/** The public pages' header: wordmark home, sign in, and the one main action. `bare` keeps only the wordmark (the 404, which signed-in people see too). */
export function PublicNav({ bare = false }: { bare?: boolean }) {
  return (
    <header className="land-nav">
      <Link href="/" className="wordmark" aria-label="Pursuit, home"><span className="logo"><PursuitMark /></span>Pursuit</Link>
      {!bare && <nav aria-label="Account"><Link href="/login">Sign in</Link><Link className="btn" href="/register">Sign up free</Link></nav>}
    </header>
  );
}

export function PublicFoot() {
  return (
    <footer className="land-foot">
      <div className="foot-brand">
        <Link href="/" className="wordmark"><span className="logo"><PursuitMark /></span>Pursuit</Link>
        <p>Hiring posts read as jobs or leads, with follow-ups that keep&nbsp;going.</p>
      </div>
      <nav aria-label="Footer">
        <Link href="/register">Sign up</Link><Link href="/login">Sign in</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link>
      </nav>
      <p className="foot-copy">© {new Date(requestNow()).getFullYear()} Pursuit</p>
    </footer>
  );
}
