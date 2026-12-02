import Link from "next/link";

export default function NotFound() {
  return (
    <div className="authwrap">
      <div className="authcard glass">
        <h1 style={{ fontSize: 22 }}>We could not find that page</h1>
        <p className="sub">The link may be old or mistyped. Your work is safe.</p>
        <Link href="/" className="btn">Go to Pursuit</Link>
      </div>
    </div>
  );
}
