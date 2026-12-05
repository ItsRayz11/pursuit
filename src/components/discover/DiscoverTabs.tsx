import Link from "next/link";

/** Switches between the hiring feed and the web search inside Discover. */
export function DiscoverTabs({ on }: { on: "hiring" | "search" }) {
  return (
    <nav className="seg" aria-label="Discover views">
      <Link href="/discover" className={on === "hiring" ? "on" : ""} aria-current={on === "hiring" ? "page" : undefined}>Hiring now</Link>
      <Link href="/discover/search" className={on === "search" ? "on" : ""} aria-current={on === "search" ? "page" : undefined}>Search the web</Link>
    </nav>
  );
}
