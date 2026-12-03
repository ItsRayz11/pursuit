"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { PasswordField } from "./PasswordField";

type AuthError = { status?: number; code?: string; message?: string } | null | undefined;

/** Turns Better Auth errors into one plain sentence that says what to do next. */
function explain(e: AuthError, ctx: "signin" | "signup" | "reset"): string {
  if (!e) return "";
  if (!e.status && /^Could not reach/.test(e.message ?? "")) return e.message!;
  if (e.status === 429) return "Too many attempts. Wait a minute, then try again.";
  if (e.code === "EMAIL_NOT_VERIFIED") return "Confirm your email first. We sent a new link to your inbox.";
  if (/disabled/i.test(e.message ?? "")) return "This account is disabled. Contact support.";
  if (ctx === "signin") return "Email or password is incorrect.";
  if (ctx === "signup" && /exist/i.test(e.message ?? "")) return "An account with this email already exists. Sign in instead, or reset your password.";
  if (ctx === "reset" && /token/i.test(e.message ?? "")) return "This reset link has expired or was already used. Ask for a new one.";
  return e.message ?? "Something went wrong. Try again.";
}

/** A dropped connection rejects instead of returning { error }; turn it into an error so busy buttons always recover. */
async function safe<T extends { error?: AuthError }>(p: Promise<T>): Promise<T | { data?: undefined; error: NonNullable<AuthError> }> {
  try { return await p; } catch { return { error: { message: "Could not reach the server. Check your connection and try again." } }; }
}

/** Only same-site paths are allowed as a post-login destination. */
function safeNext(v: string | null) {
  // Browsers read "\" as "/", so "/\evil.com" would leave the site; control characters can smuggle the same trick.
  if (!v || !v.startsWith("/") || v.startsWith("//") || /[\\\x00-\x1f]/.test(v)) return "/";
  try {
    const u = new URL(v, window.location.origin);
    return u.origin === window.location.origin ? u.pathname + u.search + u.hash : "/";
  } catch {
    return "/";
  }
}

function GoogleButton({ next, onError }: { next: string; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); onError("");
    try {
      const r = await authClient.signIn.social({ provider: "google", callbackURL: next });
      if (r?.error) { setBusy(false); onError(r.error.status === 429 ? "Too many attempts. Wait a minute, then try again." : "Google sign-in is not available right now. Use email instead."); }
    } catch {
      setBusy(false); onError("Could not reach Google. Check your connection and try again.");
    }
  }
  return (
    <button type="button" className="btn ghost social" disabled={busy} onClick={go}>
      <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
      {busy ? "Opening Google" : "Continue with Google"}
    </button>
  );
}

export function SignInForm({ google }: { google: boolean }) {
  const router = useRouter();
  const sp = useSearchParams();
  const next = safeNext(sp.get("next"));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const notice = sp.get("reset") === "1" ? "Password changed. Sign in with the new one." : sp.get("verified") === "1" ? "Email confirmed. Sign in to continue." : "";

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(""); setBusy(true);
    const f = new FormData(e.currentTarget);
    const res = await safe(authClient.signIn.email({ email: String(f.get("email")).trim(), password: String(f.get("password")), rememberMe: f.get("remember") === "on" }));
    setBusy(false);
    if (res.error) return setErr(explain(res.error, "signin"));
    router.replace(next); router.refresh();
  }

  return (
    <form className="authform" onSubmit={submit} noValidate={false}>
      <h1>Sign in</h1>
      <p className="sub">New here? <Link href={`/register${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}>Create an account</Link></p>
      {notice && <p className="ok-msg" role="status">{notice}</p>}
      {google && <><GoogleButton next={next} onError={setErr} /><div className="or"><span>or with email</span></div></>}
      <label className="field"><span>Email</span><input type="email" name="email" required autoComplete="email" autoFocus /></label>
      <PasswordField autoComplete="current-password" />
      <div className="rowbetween">
        <label className="check"><input type="checkbox" name="remember" defaultChecked /> Keep me signed in</label>
        <Link href="/forgot-password">Forgot password?</Link>
      </div>
      <p className="err" role="alert" aria-live="assertive">{err}</p>
      <button className="btn" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button>
    </form>
  );
}

export function SignUpForm({ google, invite }: { google: boolean; invite?: { token: string; email: string; name: string; workspace: string } }) {
  const router = useRouter();
  const sp = useSearchParams();
  const next = safeNext(sp.get("next"));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr("");
    const f = new FormData(e.currentTarget);
    if (!f.get("terms")) return setErr("Accept the terms to create an account.");
    const password = String(f.get("password"));
    if (password.length < 10) return setErr("Use at least 10 characters for your password.");
    setBusy(true);
    const email = invite?.email ?? String(f.get("email")).trim();
    const res = await safe(authClient.signUp.email({
      email, password, name: String(f.get("name")).trim(), callbackURL: "/login?verified=1",
      fetchOptions: invite ? { headers: { "x-invite-token": invite.token } } : undefined,
    }));
    setBusy(false);
    if (res.error) return setErr(explain(res.error, "signup"));
    // With email verification on there is no session yet: show where the link went.
    if (!res.data?.token) return setSentTo(email);
    router.replace(invite ? "/" : next === "/" ? "/onboarding" : next); router.refresh();
  }

  if (sentTo) {
    return (
      <div className="authform">
        <h1>Check your email</h1>
        <p>We sent a confirmation link to <b>{sentTo}</b>. Open it to finish creating your account. The link works for 24 hours.</p>
        <p className="sub">Nothing arrived? Check spam, or <Link href="/login">sign in</Link> to get a new link.</p>
      </div>
    );
  }

  return (
    <form className="authform" onSubmit={submit}>
      <h1>{invite ? `Join ${invite.workspace}` : "Create your account"}</h1>
      <p className="sub">{invite ? "You were invited to this workspace." : <>Already have one? <Link href="/login">Sign in</Link></>}</p>
      {google && !invite && <><GoogleButton next="/onboarding" onError={setErr} /><div className="or"><span>or with email</span></div></>}
      <label className="field"><span>Your name</span><input type="text" name="name" required maxLength={80} autoComplete="name" defaultValue={invite?.name} autoFocus /></label>
      <label className="field"><span>Email</span>
        {invite ? <input type="email" value={invite.email} readOnly aria-readonly /> : <input type="email" name="email" required autoComplete="email" />}
      </label>
      <PasswordField autoComplete="new-password" meter />
      <label className="check"><input type="checkbox" name="terms" required /> I agree to the <Link href="/terms" target="_blank">terms</Link> and <Link href="/privacy" target="_blank">privacy policy</Link></label>
      <p className="err" role="alert" aria-live="assertive">{err}</p>
      <button className="btn" disabled={busy}>{busy ? "Creating account" : "Create account"}</button>
    </form>
  );
}

export function ForgotForm({ emailOn }: { emailOn: boolean }) {
  const [done, setDone] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(""); setBusy(true);
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    const res = await safe(authClient.requestPasswordReset({ email, redirectTo: "/reset-password" }));
    setBusy(false);
    if (res.error) return setErr(explain(res.error, "reset"));
    setDone(email);
  }
  if (done) {
    return (
      <div className="authform">
        <h1>{emailOn ? "Check your email" : "No email was sent"}</h1>
        {emailOn
          ? <p>If an account exists for <b>{done}</b>, a reset link is on its way. It works for one hour.</p>
          : <p>Email sending is not set up on this server, so no reset link was sent to <b>{done}</b>. Ask the site owner to reset your password.</p>}
        <p className="sub"><Link href="/login">Back to sign in</Link></p>
      </div>
    );
  }
  return (
    <form className="authform" onSubmit={submit}>
      <h1>Reset your password</h1>
      <p className="sub">Enter the email you signed up with and we will send you a link to choose a new password.</p>
      {!emailOn && <p className="note-warn">Email sending is not set up on this server yet, so the link will not arrive. Ask the site owner to reset it.</p>}
      <label className="field"><span>Email</span><input type="email" name="email" required autoComplete="email" autoFocus /></label>
      <p className="err" role="alert">{err}</p>
      <button className="btn" disabled={busy}>{busy ? "Sending" : "Send reset link"}</button>
      <p className="sub"><Link href="/login">Back to sign in</Link></p>
    </form>
  );
}

export function ResetForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const token = sp.get("token") ?? "";
  const bad = sp.get("error");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (!token || bad) {
    return (
      <div className="authform">
        <h1>Link not valid</h1>
        <p>This reset link has expired or was already used.</p>
        <Link className="btn" href="/forgot-password">Ask for a new link</Link>
      </div>
    );
  }
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const a = String(f.get("password")), b = String(f.get("confirm"));
    if (a.length < 10) return setErr("Use at least 10 characters.");
    if (a !== b) return setErr("The two passwords do not match.");
    setErr(""); setBusy(true);
    const res = await safe(authClient.resetPassword({ newPassword: a, token }));
    setBusy(false);
    if (res.error) return setErr(explain(res.error, "reset"));
    router.replace("/login?reset=1");
  }
  return (
    <form className="authform" onSubmit={submit}>
      <h1>Choose a new password</h1>
      <p className="sub">You will be signed out on your other devices.</p>
      <PasswordField label="New password" autoComplete="new-password" meter />
      <PasswordField name="confirm" label="Repeat new password" autoComplete="new-password" />
      <p className="err" role="alert">{err}</p>
      <button className="btn" disabled={busy}>{busy ? "Saving" : "Save new password"}</button>
    </form>
  );
}
