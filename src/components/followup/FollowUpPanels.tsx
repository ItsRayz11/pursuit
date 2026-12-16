import Link from "next/link";
import { CollapseButton } from "@/components/CollapseButton";
import type { SendInfo } from "@/lib/whatsapp/send";
import { ActionForm, Submit } from "@/components/ActionForm";
import { RescheduleButton } from "@/components/FollowUpActions";
import { addConversationAction, confirmConversationAction, deleteConversationAction, readImportedAction } from "@/app/(app)/leads/followup-actions";
import type { schema } from "@/db";
import { ANGLE_LABEL, type Angle } from "@/lib/followup/angles";
import { ACCOUNT_LABEL } from "@/lib/followup/facts";
import type { followUpPanel } from "@/lib/followup/service";
import { NOWS, NOW_LABEL, STAGES, STAGE_LABEL, rank, type Now } from "@/lib/journey";
import { normalizePhone } from "@/lib/phone";
import { requestNow } from "@/lib/time";
import { DraftBox, type QueueBar } from "./DraftBox";
import { Tip } from "@/components/Tip";
import { Warn } from "@/components/Warn";

type Panel = Awaited<ReturnType<typeof followUpPanel>>;
type Conversation = Panel["conversations"][number];
type Lead = typeof schema.lead.$inferSelect;
const PREFERS = { text: "Text", voice: "Voice notes", call: "Calls" } as const;

/** When to write next, why, and one message to check and send. */
export function NextMessage({ lead, panel, tz, autoDraft = false, send = null, queue = null, bare = false }: { lead: Lead; panel: Panel; tz: string; autoDraft?: boolean; send?: SendInfo | null; queue?: QueueBar | null;
  /** Inside a lead tile: no box or heading of its own. */
  bare?: boolean }) {
  // The send queue keeps its own fold state: folding this box on a lead page must not hide the queue's main content.
  const { draft, task, profile, facts } = panel;
  const when = task?.dueAt.toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
  const decide = task?.notes?.includes("Decide whether to stop");
  const Box = bare ? BareBox : NextBox;
  const noFacts = facts.live === 0 ? (facts.total ? "No confirmed offer fact fits this lead, so messages will not mention terms." : "There are no offer facts yet, so messages will not mention terms.") : null;
  const limitHit = !!panel.today && panel.today.count >= panel.today.limit;
  // On the lead page the explanations sit behind one (i), and Snooze is the clock button next to Log result.
  const head = bare ? (
    <div className="next-head">
      <h3 className="title-tip">Next message <Tip>{when ? "" : "Nothing is planned yet. Send a message or add a conversation, and the next one is planned for you. "}
        {panel.today && !limitHit ? `New people messaged today: ${panel.today.count} of ${panel.today.limit}. ` : ""}{noFacts ?? "Messages state offer terms only from your confirmed offer facts."}</Tip></h3>
      <Link className="linkish" href="/settings/offer">{noFacts ? "Add offer facts" : "Offer facts"}</Link>
    </div>
  ) : <RescheduleButton leadId={lead.id} name={lead.name} label="Snooze" />;
  return (
    <Box head={head} foldId={autoDraft ? "sendq-next" : "lead-next"}>
      {(when || !bare) && <p className="why">{when ? <><b>{when}</b>{task?.notes ? ` · ${task.notes}` : ""}</> : "Nothing is planned yet. Send a message or add a conversation, and the next one is planned for you."}</p>}
      {decide && <p className="sub title-tip">Stop or send one more? <Tip>To stop, set Now to “Said no” or “Not a fit” under Journey. To keep going, send one more message.</Tip></p>}
      {profile.handoff && <p className="jreview" role="note"><b>Answer this one yourself:</b> {profile.handoff}</p>}
      {panel.today && (limitHit
        ? <Warn why="Messaging many new people in one day can get your WhatsApp number reported.">Daily limit reached ({panel.today.count} of {panel.today.limit}). Leave this one for tomorrow.</Warn>
        : !bare && <p className="sub">New people messaged today: {panel.today.count} of {panel.today.limit}</p>)}
      {panel.stop > 0 ? <>
        <Warn why={<>Another message could get your number reported. If they answer the call, log the result. If they wrote to you, {queue ? "press They replied" : "log it as Seen and replied"}. Otherwise close the lead.</>}>No reply after {panel.stop} messages. Call instead.</Warn>
        {queue && <div className="acts sendq-bar"><span className="sendq-pos" aria-label={`Lead ${queue.pos} of ${queue.total}`}>{queue.pos}/{queue.total}</span><Link className="chip primary" href={queue.skipHref}>Next lead</Link></div>}
      </>
      : <DraftBox key={draft?.id ?? "none"} leadId={lead.id} name={lead.name} recent={panel.recent} digits={normalizePhone(lead.phoneRaw)} canDraft={!profile.handoff} autoDraft={autoDraft} send={send} queue={queue}
        draft={draft && { id: draft.id, text: draft.text, angle: draft.angle && ANGLE_LABEL[draft.angle as Angle], voice: draft.voice, needsAnswer: draft.needsAnswer }} />}
      {!bare && facts.live === 0 && <p className="sub">{facts.total ? "No confirmed offer fact fits this lead, so messages will not mention terms." : "There are no offer facts yet, so messages will not mention terms."} <Link href="/settings/offer">Open offer facts</Link></p>}
    </Box>
  );
}

const NextBox = ({ head, foldId, children }: { head: React.ReactNode; foldId: string; children: React.ReactNode }) => (
  <section className="panel glass" id="next" data-collapsible>
    <div className="panel-head" data-keep><h2>Next message</h2><div className="acts">{head}<CollapseButton id={foldId} label="next message" /></div></div>
    {children}
  </section>
);
const BareBox = ({ head, children }: { head: React.ReactNode; foldId: string; children: React.ReactNode }) => (
  <div className="tile-body next-bare" id="next">{head}{children}</div>
);

/** Who wrote last is read from the chat itself and beats the AI's guess, except for a clear no or a request for time. */
function suggestedNow(lead: Lead, conv: Conversation): Now {
  const said = conv.reading?.now;
  if (said && ["said_no", "not_a_fit", "busy"].includes(said)) return said;
  if (conv.lastFrom) return conv.lastFrom === "lead" ? "your_turn" : "waiting";
  return said ?? (lead.closedAt ? (lead.nowState as Now) : "waiting");
}

function Confirm({ lead, conv, tz }: { lead: Lead; conv: Conversation; tz: string }) {
  const r = conv.reading;
  const stage = r?.stage && rank(r.stage) > rank(lead.stage) ? r.stage : lead.stage;
  const known = knownOf(lead);
  const ahead = known.promised && known.promised.slice(0, 10) >= new Date(requestNow()).toLocaleDateString("en-CA", { timeZone: tz }) ? known.promised : null;
  const [day, time] = (r?.promised ?? ahead ?? "").split("T");
  const text = (name: string, label: string, value: string | null | undefined, max: number, placeholder?: string) => (
    <label className="field"><span>{label}</span><input type="text" name={name} maxLength={max} placeholder={placeholder} defaultValue={value ?? ""} /></label>
  );
  return (
    <ActionForm action={confirmConversationAction} className="panel-in">
      <input type="hidden" name="leadId" value={lead.id} /><input type="hidden" name="conversationId" value={conv.id} />
      <h3>Check what this means</h3>
      <details className="reveal"><summary>Show the text</summary><p className="prose chat">{conv.text}</p></details>
      <label className="field"><span>Summary</span><textarea name="summary" rows={2} maxLength={400} defaultValue={r?.summary ?? known.summary ?? ""} /></label>
      <div className="jform">
        <label className="field"><span>How far they got</span><select name="stage" defaultValue={stage}>{STAGES.filter((s) => rank(s) >= rank(lead.stage)).map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></label>
        <label className="field"><span>What is happening now</span><select name="now" defaultValue={suggestedNow(lead, conv)}>{NOWS.map((n) => <option key={n} value={n}>{NOW_LABEL[n]}</option>)}</select></label>
        <label className="field"><span>Day they asked for</span><input type="date" name="promisedDay" defaultValue={day} /></label>
        <label className="field"><span>Time, if they gave one</span><input type="time" name="promisedTime" defaultValue={time ?? ""} /></label>
        <label className="field"><span>Or wait this many days</span><input type="number" name="waitDays" min={0} max={90} defaultValue={r?.wait?.days ?? ""} /></label>
        {text("waitReason", "Why wait", r?.wait?.reason, 150, "Travelling, waiting for funds")}
        {text("objection", "What holds them back", r?.objection ?? known.objection, 200)}
        {text("currentCard", "Card or bank they use now", r?.currentCard ?? known.currentCard, 80)}
        <label className="field"><span>Account type</span><select name="account" defaultValue={r?.account ?? known.account ?? ""}><option value="">Not known</option><option value="ad_spender">{ACCOUNT_LABEL.ad_spender}</option><option value="normal">{ACCOUNT_LABEL.normal}</option></select></label>
        <label className="field"><span>Prefers</span><select name="prefers" defaultValue={r?.prefers ?? known.prefers ?? ""}><option value="">Not known</option>{Object.entries(PREFERS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        {text("language", "Language", r?.language ?? known.language, 40, "Roman Urdu")}
        {text("handoff", "Only you should answer this", r?.handoff, 150, "USDT, rates, payment")}
      </div>
      <p className="sub title-tip">Times in {tz.replace(/_/g, " ")} <Tip>“Said no” and “Not a fit” stop all follow-ups.{lead.closedAt ? " Any other choice opens this lead again." : ""}</Tip></p>
      <div><Submit className="chip primary">Save to lead</Submit></div>
    </ActionForm>
  );
}

/** What earlier conversations already settled, so a new one does not blank it. */
const knownOf = (lead: Lead) => (lead.chatProfile ?? {}) as Panel["profile"];

const Remove = ({ leadId, id }: { leadId: string; id: string }) => (
  <ActionForm action={deleteConversationAction}>
    <input type="hidden" name="leadId" value={leadId} /><input type="hidden" name="conversationId" value={id} />
    <Submit className="chip" pendingText="Deleting">Delete text</Submit>
  </ActionForm>
);

/** What the lead told us, and a place to add more. Nothing changes on the lead before the person checks it. */
export function Conversations({ lead, panel, tz, write, bare = false }: { lead: Lead; panel: Panel; tz: string; write: boolean; bare?: boolean }) {
  const { profile: p, conversations } = panel;
  const open = conversations.filter((c) => c.status === "new"), saved = conversations.filter((c) => c.status === "confirmed"), imported = conversations.filter((c) => c.status === "imported");
  const known = ([
    ["Holds them back", p.objection], ["Uses now", p.currentCard], ["Account", p.account && ACCOUNT_LABEL[p.account]], ["Prefers", p.prefers && PREFERS[p.prefers]], ["Language", p.language],
  ] as const).filter(([, v]) => v);
  const fmt = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: tz, day: "numeric", month: "short", year: "numeric" });
  return (
    <Wrap bare={bare}>
      {p.summary && <p className="prose">{p.summary}</p>}
      {known.length > 0 && <dl className="kv">{known.map(([k, v]) => <div key={k} style={{ display: "contents" }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {write && open.map((c) => <div key={c.id} className="split"><Confirm lead={lead} conv={c} tz={tz} /><Remove leadId={lead.id} id={c.id} /></div>)}
      {write && (
        <ActionForm action={addConversationAction} resetOnOk className={`panel-in${open.length || p.summary ? " split" : ""}`}>
          <input type="hidden" name="leadId" value={lead.id} />
          {/* The (i) sits outside the <label>: a button inside it would take the label away from the text box. */}
          <div className="field"><span className="title-tip"><label htmlFor={`conv-${lead.id}`}>Add a conversation</label> <Tip label="Privacy">Private details are removed first: names we know, phone numbers, emails and wallet addresses are taken out before the AI reads it. Nothing changes on the lead until you check the result.</Tip></span>
            <textarea id={`conv-${lead.id}`} name="text" rows={2} required placeholder="Paste the WhatsApp chat, or write what was said on the call" /></div>
          <div className="log-foot"><Submit className="chip sm primary" pendingText="Reading">Add</Submit><Link className="linkish" href="/followups/import">Import WhatsApp chats</Link></div>
        </ActionForm>
      )}
      {imported.length > 0 && (
        <details className="reveal split"><summary className="title-tip">Imported chats ({imported.length}) <Tip>Exported from WhatsApp. Drafts already use them. Read with AI to update the stage and what is happening now.</Tip></summary>
          <ul className="list chats">{imported.map((c) => (
            <li key={c.id}><div><b>{c.firstAt && c.lastAt ? (fmt(c.firstAt) === fmt(c.lastAt) ? fmt(c.lastAt) : `${fmt(c.firstAt)} – ${fmt(c.lastAt)}`) : fmt(c.createdAt)}</b>
              <details className="reveal"><summary>Show the text</summary><p className="prose chat">{c.text}</p></details></div>
              {write && <div className="acts">
                <ActionForm action={readImportedAction}><input type="hidden" name="leadId" value={lead.id} /><input type="hidden" name="conversationId" value={c.id} /><Submit className="chip" pendingText="Reading">Read with AI</Submit></ActionForm>
                <Remove leadId={lead.id} id={c.id} /></div>}</li>
          ))}</ul>
        </details>
      )}
      {saved.length > 0 && (
        <details className="reveal split"><summary>Saved conversations ({saved.length})</summary>
          <ul className="list chats">{saved.map((c) => <li key={c.id}><div><b>{fmt(c.createdAt)}</b><p className="prose chat">{c.text}</p></div>{write && <Remove leadId={lead.id} id={c.id} />}</li>)}</ul>
        </details>
      )}
    </Wrap>
  );
}

const Wrap = ({ bare, children }: { bare: boolean; children: React.ReactNode }) => bare ? <div className="tile-body" id="conversations">{children}</div> : (
  <section className="panel glass" id="conversations" data-collapsible>
    <div className="sec-head" data-keep><h2>Conversation</h2><CollapseButton id="lead-conversation" label="conversation" /></div>
    {children}
  </section>
);
