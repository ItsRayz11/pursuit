import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { ExternalLink } from "lucide-react";
import { NOW_LABEL, STAGE_LABEL, type Now, type Stage } from "@/lib/journey";
import { TheyReplied } from "@/components/followup/TheyReplied";
import { db, schema } from "@/db";
import { canWrite, requireCtx } from "@/lib/session";
import { sendQueue } from "@/lib/followups";
import { followUpPanel } from "@/lib/followup/service";
import { workspaceSettings } from "@/lib/workspace-settings";
import { isCardFlow } from "@/lib/journey-db";
import { NextMessage } from "@/components/followup/FollowUpPanels";
import { sendInfo } from "@/lib/whatsapp/send";
import { LeadLink } from "@/components/LeadLink";
import { Tip } from "@/components/Tip";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const UUID = /^[0-9a-f-]{36}$/i;

/** One lead at a time: read the draft, send it in WhatsApp, confirm, and the next lead comes up. */
export default async function SendQueue({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await requireCtx();
  const sp = await searchParams;
  const skipped = String(sp.skip ?? "").split(",").filter((s) => UUID.test(s)).slice(0, 100);
  const head = (sub?: React.ReactNode) => (
    <header className="top"><div><div className="top-title"><h1>Send queue</h1>
      <Tip>Your leads with a phone number and a follow-up due today or earlier. Open WhatsApp with the draft, send it there, then confirm here and the next lead comes up.</Tip>
      {sub}</div></div>
      <div className="acts"><Link className="chip" href="/followups">All follow-ups</Link></div></header>
  );

  const settings = await workspaceSettings(c.workspaceId);
  if (c.kind !== "client" || !isCardFlow(settings) || !canWrite(c)) return (<>{head()}<section className="panel glass"><p className="empty">
    {!canWrite(c) ? "Your role can view leads but not send messages." : c.kind !== "client" ? "The send queue is for client leads. Switch to Find clients."
      : c.role === "admin" ? <>Turn on <Link href="/settings#workspace">WhatsApp drafts and milestones</Link> in Settings to use the send queue.</>
      : "Ask an admin to turn on WhatsApp drafts and milestones in Settings to use the send queue."}
  </p></section></>);

  const all = await sendQueue(c);
  const rest = all.filter((r) => !skipped.includes(r.leadId));
  const cur = rest[0];
  if (!cur) return (<>{head()}<section className="panel glass"><p className="empty">
    {all.length ? <>Only skipped leads are left. <Link href="/followups/send">Start again</Link></> : "Nothing to send. Every follow-up due today is done."}
  </p></section></>);

  const [l] = await db.select().from(schema.lead).where(and(eq(schema.lead.id, cur.leadId), eq(schema.lead.workspaceId, c.workspaceId))).limit(1);
  const panel = await followUpPanel(c, l);
  const [said] = await db.select({ text: schema.waMessage.text, type: schema.waMessage.type, at: schema.waMessage.at }).from(schema.waMessage)
    .where(and(eq(schema.waMessage.leadId, l.id), eq(schema.waMessage.direction, "in"))).orderBy(desc(schema.waMessage.at)).limit(1);
  const replies = all.filter((r) => r.replied).length;
  const pos = all.length - rest.length + 1;
  const skipHref = `/followups/send?skip=${[...skipped, l.id].join(",")}`;
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: c.tz });
  const overdue = day(cur.dueAt) < day(new Date());
  return (
    <>
      {head(<span className="sub">{pos} of {all.length}{all.length >= 200 ? "+" : ""}{replies ? ` · ${replies} replied` : ""}</span>)}
      <div className="sendq">
        <section className="panel glass sendq-lead" aria-label="Lead">
          <div className="sendq-head">
            <h2>{l.name}</h2>
            <div className="sendq-pills">
              {cur.replied && <span className="pill acc">Replied</span>}
              <span className={`pill ${overdue ? "crit" : "warn"}`}>{overdue ? "Overdue" : "Due today"}</span>
            </div>
          </div>
          <p className="sub sendq-meta">{[l.company, l.phoneRaw].filter(Boolean).join(" · ")}</p>
          <dl className="kv sendq-kv"><dt>Stage</dt><dd>{STAGE_LABEL[l.stage as Stage] ?? l.stage}</dd><dt>Now</dt><dd>{NOW_LABEL[l.nowState as Now] ?? l.nowState}</dd></dl>
          {said && <p className="wa-msg in sendq-said"><span className="wa-text">{said.text ?? `(${said.type})`}</span>
            <span className="wa-meta">{said.at.toLocaleString("en-GB", { timeZone: c.tz, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}</span></p>}
          <div className="acts">
            <LeadLink id={l.id} className="chip"><ExternalLink size={15} aria-hidden />Open lead</LeadLink>
            <TheyReplied leadId={l.id} name={l.name} />
          </div>
        </section>
        <NextMessage key={l.id} lead={l} panel={panel} tz={c.tz} autoDraft send={await sendInfo(c, l)} queue={{ pos, total: all.length, skipHref }} />
      </div>
    </>
  );
}
