import "server-only";

/**
 * Transactional email through Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email).
 * Configure RESEND_API_KEY and EMAIL_FROM (e.g. "Pursuit <hello@yourdomain.com>") in the host env or on /admin.
 * Without them, emailEnabled() is false: sign-up does not require verification, and links are logged on the server
 * so a developer can still complete the flow locally.
 */
export const emailEnabled = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

type Creds = { apiKey: string; from: string };

export async function sendEmail(to: string, subject: string, text: string, html?: string, creds?: Creds): Promise<{ ok: boolean; error?: string }> {
  const apiKey = creds?.apiKey ?? process.env.RESEND_API_KEY, from = creds?.from ?? process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    console.info(`[email disabled] to=${to} subject="${subject}"\n${text}`);
    return { ok: false, error: "Email is not configured on this server." };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, subject, text, html: html ?? undefined }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // Resend explains refusals (unverified domain, bad key) in the body; pass that on so an admin can fix it.
      const detail = await res.json().then((j: { message?: string }) => j?.message).catch(() => undefined);
      return { ok: false, error: `Email provider error ${res.status}${detail ? `: ${String(detail).slice(0, 200)}` : ""}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Email failed" };
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** One plain, accessible layout for every system email: a heading, one paragraph, one button, the raw link as fallback. */
export function actionEmail(heading: string, body: string, cta: string, url: string) {
  const text = `${heading}\n\n${body}\n\n${cta}: ${url}\n\nIf you did not ask for this, ignore this email.`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px;color:#10211e">
<h1 style="font-size:20px;margin:0 0 12px">${esc(heading)}</h1><p style="line-height:1.5">${esc(body)}</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#0f766e;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:600">${esc(cta)}</a></p>
<p style="font-size:12px;color:#51655f">Or paste this link into your browser:<br>${esc(url)}</p>
<p style="font-size:12px;color:#51655f">If you did not ask for this, ignore this email.</p></div>`;
  return { text, html };
}
