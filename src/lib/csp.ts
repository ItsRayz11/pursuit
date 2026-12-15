/**
 * Content-Security-Policy for pages. Scripts run only with this request's nonce (Next adds it to its own scripts during server
 * rendering) or when loaded by such a script ('strict-dynamic'), so an injected <script> or inline handler does not run.
 * Styles keep 'unsafe-inline': React style attributes need it, and CSS cannot run code.
 */
export function pageCsp(nonce: string, dev: boolean, meta = false): string {
  // When Meta's "Connect with WhatsApp" signup is set up: its SDK talks to and frames facebook.com. Every page gets it, because
  // the app moves between pages without reloading and keeps the policy of the first page it loaded. Scripts stay nonce-only.
  const fb = meta ? " https://*.facebook.com https://*.facebook.net" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${fb}`,
    "font-src 'self' data:",
    "worker-src 'self'", // the install service worker (public/sw.js); 'strict-dynamic' would otherwise ignore 'self'
    "manifest-src 'self'",
    `connect-src 'self'${dev ? " ws:" : ""}${fb}`,
    ...(meta ? [`frame-src${fb}`] : []),
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com",
    "object-src 'none'",
  ].join("; ");
}

/** For API routes and other non-page responses: nothing may load or frame them. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

export const newNonce = () => btoa(crypto.randomUUID());
