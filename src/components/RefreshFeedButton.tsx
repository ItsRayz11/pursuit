"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { refreshFeedAction } from "@/app/(app)/feed-actions";

/** Asks for a fresh read of every job source. The server allows one refresh at a time and at most one per 30 minutes per visitor-triggered run. */
export function RefreshFeedButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  const router = useRouter();
  return (
    <div className="acts" style={{ alignItems: "center" }}>
      {msg && <span className="sub" role="status">{msg}</span>}
      <button type="button" className="chip" disabled={pending} onClick={() => start(async () => {
        setMsg("Checking every source. This takes up to a minute.");
        const r = await refreshFeedAction();
        setMsg(r.message);
        router.refresh();
      })}>
        <RefreshCw size={16} aria-hidden className={pending ? "spin" : ""} />{pending ? "Refreshing" : "Refresh feed"}
      </button>
    </div>
  );
}
