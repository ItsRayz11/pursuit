"use client";
import { useActionState } from "react";
import { claimAdminAction, type ClaimState } from "./actions";

export function ClaimForm({ email }: { email: string }) {
  const [state, run, busy] = useActionState<ClaimState, FormData>(claimAdminAction, undefined);
  return (
    <form className="authform" action={run}>
      <h1>Set up the platform admin</h1>
      <p className="sub">Signed in as <b>{email}</b>. Enter the setup code from the host&apos;s environment settings (<code>OWNER_CLAIM_SECRET</code>). This account then gets the admin panel, and this page closes.</p>
      <label className="field"><span>Setup code</span><input type="password" name="code" required autoComplete="off" spellCheck={false} /></label>
      {state?.error && <p className="err" role="alert">{state.error}</p>}
      <button className="btn" type="submit" disabled={busy}>{busy ? "Checking" : "Make me admin"}</button>
    </form>
  );
}
