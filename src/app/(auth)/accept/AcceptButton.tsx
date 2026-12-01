"use client";
import { useState, useTransition } from "react";
import { acceptInviteAction } from "./actions";

export function AcceptButton({ token }: { token: string }) {
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  return (
    <>
      <p className="err" role="alert">{err}</p>
      <button className="btn" disabled={pending} onClick={() => start(async () => { const r = await acceptInviteAction(token); if (r?.error) setErr(r.error); })}>
        {pending ? "Joining" : "Accept and open workspace"}
      </button>
    </>
  );
}
