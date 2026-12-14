import "server-only";

const base = () => (process.env.WHATSAPP_GRAPH_URL || "https://graph.facebook.com").replace(/\/$/, "");

/**
 * Asks Meta whether this token can see this phone number. Connecting a number needs this proof, so nobody can
 * claim another business's number ID and receive its messages.
 */
export async function checkNumber(phoneNumberId: string, token: string): Promise<{ ok: true; display: string | null } | { ok: false; error: string }> {
  if (!/^\d{5,30}$/.test(phoneNumberId)) return { ok: false, error: "Use the number ID Meta shows: digits only." };
  try {
    const res = await fetch(`${base()}/${phoneNumberId}?fields=display_phone_number`, {
      headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000), cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as { id?: unknown; display_phone_number?: unknown };
    if (!res.ok || String(body.id ?? "") !== phoneNumberId) {
      return { ok: false, error: "Meta did not confirm this number for that token. Check the Phone number ID, and that the token has WhatsApp access to it." };
    }
    return { ok: true, display: typeof body.display_phone_number === "string" ? body.display_phone_number.slice(0, 30) : null };
  } catch {
    return { ok: false, error: "Could not reach Meta to check the number. Try again." };
  }
}
