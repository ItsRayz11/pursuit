/**
 * Content-Security-Policy for pages. Scripts run only with this request's nonce (Next adds it to its own scripts during server
 * rendering) or when loaded by such a script ('strict-dynamic'), so an injected <script> or inline handler does not run.
 * Styles keep 'unsafe-inline': React style attributes need it, and CSS cannot run code.
 */
export function pageCsp(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws:" : ""}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com",
    "object-src 'none'",
  ].join("; ");
}

/** For API routes and other non-page responses: nothing may load or frame them. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

export const newNonce = () => btoa(crypto.randomUUID());
