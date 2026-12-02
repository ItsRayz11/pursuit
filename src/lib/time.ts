/**
 * The current time for Server Components. A server component renders once per request, so reading the clock there is
 * deterministic for that render; this helper names that intent (React's purity lint cannot see the difference).
 * Do not use it inside client components: use state initialized in an event or `useState(() => Date.now())`.
 */
export function requestNow(): number {
  return Date.now();
}
