"use client";
import { useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { runIngestAction } from "./actions";

export function RunIngestButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  return (
    <div className="chips" style={{ alignItems: "center" }}>
      {msg && <span className="sub" role="status">{msg}</span>}
      <button type="button" className="chip primary" disabled={pending} onClick={() => start(async () => { setMsg("Fetching every source…"); const r = await runIngestAction(); setMsg(r?.error ?? r?.message ?? ""); })}>
        <RefreshCw size={16} aria-hidden className={pending ? "spin" : ""} />{pending ? "Running" : "Refresh now"}
      </button>
    </div>
  );
}
