import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic routing only (real checks happen on the server with the session):
 * a visitor without a session cookie who opens "/" sees the public landing page instead of being sent to /login.
 */
export function proxy(req: NextRequest) {
  const hasSession = req.cookies.has("better-auth.session_token") || req.cookies.has("__Secure-better-auth.session_token");
  if (!hasSession) return NextResponse.rewrite(new URL("/welcome", req.url));
  return NextResponse.next();
}

export const config = { matcher: "/" };
