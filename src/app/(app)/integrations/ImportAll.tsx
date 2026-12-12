"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { flash } from "@/components/Flash";
import { confirmAllAction } from "./actions";

/** "Import all ready". The banner disappears once nothing waits, so the result is shown as a toast. */
export function ImportAll({ connectionId }: { connectionId: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button type="button" className="btn sm" disabled={pending} aria-busy={pending}
      onClick={() => start(async () => { const fd = new FormData(); fd.set("connectionId", connectionId); const r = await confirmAllAction(undefined, fd); flash(r); if (r?.ok) router.refresh(); })}>
      {pending ? "Importing" : "Import all ready"}
    </button>
  );
}
