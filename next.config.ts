import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";
// Everything is served from this origin (fonts are self-hosted by next/font). Next inlines its bootstrap scripts, so
// script-src needs 'unsafe-inline'; dev mode also needs 'unsafe-eval' for fast refresh.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "object-src 'none'",
].join("; ");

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
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        { key: "Content-Security-Policy", value: csp },
      ],
    }];
  },
};

export default nextConfig;
