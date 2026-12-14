import "server-only";

/** Meta's Graph API. WHATSAPP_GRAPH_URL points tests at a stand-in; the version can be raised without a code change. */
const base = () => (process.env.WHATSAPP_GRAPH_URL || "https://graph.facebook.com").replace(/\/$/, "");
const ver = () => process.env.WHATSAPP_GRAPH_VERSION || "v27.0";
const url = (path: string) => `${base()}/${ver()}/${path}`;
const DIGITS = /^\d{5,30}$/;

/** `unknown`: Meta did not answer a send in time (or answered without an id), so the message may have gone out. */
type Fail = { ok: false; error: string; code?: number; unknown?: boolean };
type Json = Record<string, unknown>;

async function call(path: string, token: string, init: { method?: "GET" | "POST"; body?: Json } = {}): Promise<{ ok: true; body: Json } | Fail> {
  try {
    const res = await fetch(url(path), {
      method: init.method ?? "GET", cache: "no-store", signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    const body = (await res.json().catch(() => ({}))) as Json;
    if (res.ok) return { ok: true, body };
    const err = (body.error ?? {}) as { message?: unknown; code?: unknown; error_user_msg?: unknown };
    const msg = typeof err.error_user_msg === "string" ? err.error_user_msg : typeof err.message === "string" ? err.message : `Meta answered ${res.status}`;
    return { ok: false, error: msg.slice(0, 300), code: typeof err.code === "number" ? err.code : undefined };
  } catch (e) {
    // A send that timed out may still have reached Meta: saying "try again" would send it twice.
    if (init.method === "POST" && e instanceof Error && e.name === "TimeoutError") return { ok: false, error: "Meta did not answer in time.", unknown: true };
    return { ok: false, error: "Could not reach Meta. Try again." };
  }
}

/**
 * Asks Meta whether this token can see this phone number. Connecting a number needs this proof, so nobody can
 * claim another business's number ID and receive its messages.
 */
export async function checkNumber(phoneNumberId: string, token: string): Promise<{ ok: true; display: string | null } | Fail> {
  if (!DIGITS.test(phoneNumberId)) return { ok: false, error: "Use the number ID Meta shows: digits only." };
  const r = await call(`${phoneNumberId}?fields=display_phone_number`, token);
  // Say why when it is the token or the connection; any other refusal means the number is not this token's.
  if (!r.ok && r.code === 190) return { ok: false, error: "That token has expired or was revoked. Make a new one in Meta.", code: 190 };
  if (!r.ok && r.code === undefined && r.error.startsWith("Could not reach")) return r;
  if (!r.ok || String(r.body.id ?? "") !== phoneNumberId) {
    return { ok: false, error: "Meta did not confirm this number for that token. Check the Phone number ID, and that the token has WhatsApp access to it." };
  }
  return { ok: true, display: typeof r.body.display_phone_number === "string" ? r.body.display_phone_number.slice(0, 30) : null };
}

/** Embedded Signup returns a short-lived code; the app secret turns it into the business's token. */
export async function exchangeCode(code: string): Promise<{ ok: true; token: string } | Fail> {
  const id = process.env.WHATSAPP_APP_ID, secret = process.env.WHATSAPP_APP_SECRET;
  if (!id || !secret) return { ok: false, error: "The server is missing WHATSAPP_APP_ID or WHATSAPP_APP_SECRET." };
  try {
    const q = new URLSearchParams({ client_id: id, client_secret: secret, code });
    const res = await fetch(`${url("oauth/access_token")}?${q}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const body = (await res.json().catch(() => ({}))) as { access_token?: unknown; error?: { message?: unknown } };
    if (res.ok && typeof body.access_token === "string") return { ok: true, token: body.access_token };
    const why = typeof body.error?.message === "string" ? ` (${body.error.message.slice(0, 200)})` : "";
    return { ok: false, error: `Meta refused the signup code${why}. Codes last 5 minutes: run the signup again.` };
  } catch {
    return { ok: false, error: "Could not reach Meta. Try again." };
  }
}

/** Without this, Meta sends the business's webhook events to nobody. */
export async function subscribeApp(wabaId: string, token: string) {
  if (!DIGITS.test(wabaId)) return { ok: false, error: "Bad business account ID." } as Fail;
  return call(`${wabaId}/subscribed_apps`, token, { method: "POST" });
}

/** Coexistence: asks Meta to send the phone app's contacts or the last 180 days of chats. Once per signup, within 24 hours. */
export async function startSync(phoneNumberId: string, token: string, type: "history" | "smb_app_state_sync") {
  return call(`${phoneNumberId}/smb_app_data`, token, { method: "POST", body: { messaging_product: "whatsapp", sync_type: type } });
}

const sentId = (r: { ok: true; body: Json } | Fail): { ok: true; id: string } | Fail => {
  if (!r.ok) return r;
  const id = (r.body.messages as { id?: unknown }[] | undefined)?.[0]?.id;
  return typeof id === "string" ? { ok: true, id } : { ok: false, error: "Meta did not return a message id.", unknown: true };
};

/** A normal message. Meta only delivers it while the 24 hours since the lead's last message are running. */
export async function sendText(phoneNumberId: string, token: string, to: string, text: string) {
  return sentId(await call(`${phoneNumberId}/messages`, token, {
    method: "POST", body: { messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body: text } },
  }));
}

/** An approved template: the only kind Meta delivers outside the 24 hours. */
export async function sendTemplate(phoneNumberId: string, token: string, to: string, t: { name: string; language: string; params: string[] }) {
  return sentId(await call(`${phoneNumberId}/messages`, token, {
    method: "POST", body: {
      messaging_product: "whatsapp", to, type: "template",
      template: { name: t.name, language: { code: t.language }, components: t.params.length ? [{ type: "body", parameters: t.params.map((text) => ({ type: "text", text })) }] : [] },
    },
  }));
}

export type Template = { name: string; language: string; category: string; body: string; params: number };

/** The business's approved templates, with their body text and how many {{n}} blanks it has. */
export async function listTemplates(wabaId: string, token: string): Promise<{ ok: true; templates: Template[] } | Fail> {
  if (!DIGITS.test(wabaId)) return { ok: false, error: "Add the business account ID (WABA ID) first." };
  const r = await call(`${wabaId}/message_templates?fields=name,language,status,category,components&limit=100`, token);
  if (!r.ok) return r;
  const rows = (r.body.data as Json[] | undefined) ?? [];
  // Only templates Pursuit can fill: numbered blanks in the text, a plain header and no link blanks in buttons.
  const blanks = (s: unknown) => String(s ?? "").match(/\{\{\s*[^}]*\}\}/g) ?? [];
  const fits = (t: Json) => t.status === "APPROVED" && t.parameter_format !== "NAMED" && ((t.components as Json[] | undefined) ?? []).every((c) =>
    c.type === "BODY" || c.type === "FOOTER" ? true
    : c.type === "HEADER" ? (c.format ?? "TEXT") === "TEXT" && !blanks(c.text).length
    : c.type === "BUTTONS" ? !blanks(JSON.stringify(c.buttons ?? [])).length : false);
  const templates = rows.filter(fits).map((t) => {
    const body = String(((t.components as Json[] | undefined) ?? []).find((c) => c.type === "BODY")?.text ?? "");
    const nums = blanks(body).map((b) => b.replace(/[{}\s]/g, ""));
    if (nums.some((x) => !/^\d+$/.test(x))) return null;
    const params = new Set(nums).size;
    if ([...new Set(nums)].some((x) => Number(x) < 1 || Number(x) > params)) return null;
    return { name: String(t.name), language: String(t.language), category: String(t.category ?? ""), body: body.slice(0, 1024), params };
  }).filter((t): t is Template => Boolean(t && t.name && t.language && t.body));
  return { ok: true, templates };
}
