/**
 * Links that open a WhatsApp chat with the message already typed. The person presses Send themselves:
 * Pursuit never sends on its own (see docs: manual sending is free and within WhatsApp's rules).
 * Safe to import from client components: no server code here.
 */

/** Where a link opens. Phones always use the app; a computer uses WhatsApp Web unless the person picked the desktop app. */
export type WaTarget = "app" | "web" | "desktop";

/** Longer addresses can be cut off by browsers and by WhatsApp. Past this the text is left out and copied instead. */
export const MAX_URL = 2000;

/** The localStorage key for this browser's choice. It is a device preference, not an account one. */
export const TARGET_KEY = "wa-target";

export function waLink(phone: string, text: string | undefined, target: WaTarget): { href: string; withText: boolean } {
  const digits = phone.replace(/\D/g, "");
  const base = target === "app" ? `https://wa.me/${digits}` : target === "web" ? `https://web.whatsapp.com/send?phone=${digits}` : `whatsapp://send?phone=${digits}`;
  const body = text?.trim() ? text : "";
  if (!body) return { href: base, withText: false };
  const href = `${base}${target === "app" ? "?" : "&"}text=${encodeURIComponent(body)}`;
  return href.length > MAX_URL ? { href: base, withText: false } : { href, withText: true };
}

/** A touch phone or tablet opens the app; otherwise the saved choice for this computer, WhatsApp Web by default. */
export function pickTarget(coarse: boolean, saved: string | null): WaTarget {
  if (coarse) return "app";
  return saved === "desktop" ? "desktop" : "web";
}
