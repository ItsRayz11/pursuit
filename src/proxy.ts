import { NextResponse, type NextRequest } from "next/server";
import { newNonce, pageCsp } from "@/lib/csp";

/**
 * Runs before every page:
 *  - A fresh script nonce and the Content-Security-Policy that requires it (see lib/csp.ts). Next reads the nonce from the request's
 *    CSP header while rendering; the root layout makes every page render per request so the nonce is always fresh.
 *  - Optimistic routing only (real checks happen on the server with the session): a visitor without a session cookie who opens "/"
 *    sees the public landing page instead of being sent to /login.
 */
export function proxy(req: NextRequest) {
  const nonce = newNonce();
  const csp = pageCsp(nonce, process.env.NODE_ENV === "development", Boolean(process.env.WHATSAPP_APP_ID && process.env.WHATSAPP_CONFIG_ID));
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);

  const hasSession = req.cookies.has("better-auth.session_token") || req.cookies.has("__Secure-better-auth.session_token");
  const res = req.nextUrl.pathname === "/" && !hasSession
    ? NextResponse.rewrite(new URL("/welcome", req.url), { request: { headers } })
    : NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

// Pages only: API routes, build assets and files with an extension (favicon, images) are left alone.
// "[.]" rather than an escaped dot: the build drops backslashes from matchers, and a bare "." would match any character.
export const config = { matcher: ["/((?!api/|_next/static|_next/image|.*[.][a-zA-Z0-9]+$).*)"] };
