"use client";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { PasswordField } from "@/components/auth/PasswordField";

/** Change password (signs out other devices) for accounts that have one; Google-only accounts are told so. */
export function AccountSecurity({ email, hasPassword }: { email: string; hasPassword: boolean }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Remounting clears the controlled password fields after a successful change.
  const [round, setRound] = useState(0);
  return (
    <div className="acct">
      <p className="sub">Signed in as <b>{email}</b>. Changing the password signs out your other devices.</p>
      {hasPassword ? (
        <form key={round} style={{ display: "grid", gap: 10, maxWidth: 420 }} onSubmit={async (e) => {
          e.preventDefault();
          // React clears currentTarget after the handler yields, so keep the form element before awaiting.
          const form = e.currentTarget;
          const f = new FormData(form);
          const next = String(f.get("password"));
          if (next.length < 10) return setMsg({ ok: false, text: "Use at least 10 characters." });
          if (next !== String(f.get("confirm"))) return setMsg({ ok: false, text: "The new passwords do not match." });
          setBusy(true);
          const r = await authClient.changePassword({ currentPassword: String(f.get("current")), newPassword: next, revokeOtherSessions: true })
            .catch(() => ({ error: { message: "Could not reach the server. Check your connection and try again." } }));
          setBusy(false);
          if (r.error) return setMsg({ ok: false, text: /invalid|incorrect/i.test(r.error.message ?? "") ? "The current password is wrong." : r.error.message ?? "Could not change the password." });
          setRound((n) => n + 1);
          setMsg({ ok: true, text: "Password changed. Other devices were signed out." });
        }}>
          <PasswordField name="current" label="Current password" autoComplete="current-password" />
          <PasswordField label="New password" autoComplete="new-password" meter />
          <PasswordField name="confirm" label="Repeat new password" autoComplete="new-password" />
          <button className="btn" disabled={busy}>{busy ? "Saving" : "Change password"}</button>
          {msg && <p className={msg.ok ? "ok-msg" : "err"} role="status">{msg.text}</p>}
        </form>
      ) : <p className="sub">You sign in with Google, so there is no Pursuit password to change.</p>}
    </div>
  );
}
