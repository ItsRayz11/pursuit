import type { NextConfig } from "next";
import { API_CSP } from "./src/lib/csp";

/**
 * The header the host fills with the real client address, for the sign-in rate limiter. Each host overwrites its own header, so a
 * visitor cannot fake it; any other header could be sent by the visitor. Decided at build time from the host's build flag
 * (NETLIFY / VERCEL are set during builds there); AUTH_IP_HEADER overrides it for other hosts.
 */
const authIpHeader = process.env.AUTH_IP_HEADER
  || (process.env.NETLIFY === "true" ? "x-nf-client-connection-ip" : process.env.VERCEL ? "x-real-ip" : "");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  env: { AUTH_IP_HEADER: authIpHeader },
  // Imports send up to 5,000 mapped rows to a server action; 1 MB (the default) is too small for that.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  // Next 16's strict route matching locates a parallel slot's parent by its *normalized* (route-group-stripped) path.
  // Our @modal slot lives under the (app) group, so its parent normalizes to the site root — the same root every
  // other top-level route (/login, /admin, /onboarding, ...) sits at, outside that group's layout entirely. The
  // checker then wrongly demands those unrelated routes also satisfy @modal and flags them as unreachable, even
  // though they render fine. Loose matching (the documented escape hatch) turns that false-positive check off.
  deprecated: { looseRouteMatching: true },
  // Pages get a nonce-based Content-Security-Policy from src/proxy.ts; API routes get API_CSP here.
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
      ],
    }, {
      source: "/api/:path*",
      headers: [{ key: "Content-Security-Policy", value: API_CSP }],
    }];
  },
};

export default nextConfig;
