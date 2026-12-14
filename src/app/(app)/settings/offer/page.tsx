import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { ACCOUNTS, ACCOUNT_LABEL, factState, type Account } from "@/lib/followup/facts";
import { listFacts } from "@/lib/followup/service";
import { dayKey } from "@/lib/schedule";
import { requireCtx } from "@/lib/session";
import { requestNow } from "@/lib/time";
import { addFactsAction, deleteFactAction, saveFactAction } from "./actions";
import { Tip } from "@/components/Tip";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Offer facts" };

type Fact = Awaited<ReturnType<typeof listFacts>>[number];
const STATE = { live: ["ok", "In use"], expired: ["warn", "Ended, confirm again"], unconfirmed: ["mute", "To confirm"] } as const;

function Fields({ f, live }: { f?: Fact; live?: boolean }) {
  return (
    <>
      {f && <input type="hidden" name="id" value={f.id} />}
      <label className="field"><span>Fact, with exact numbers</span><input type="text" name="text" defaultValue={f?.text} maxLength={300} required /></label>
      <div className="jform">
        <label className="field"><span>Applies to</span><select name="account" defaultValue={f?.account ?? "everyone"}>{ACCOUNTS.map((a) => <option key={a} value={a}>{ACCOUNT_LABEL[a]}</option>)}</select></label>
        <label className="field"><span>Source</span><input type="text" name="source" defaultValue={f?.source ?? ""} maxLength={200} placeholder="Partner deck, page 4" /></label>
        <label className="field"><span>Last valid day (empty means no end)</span><input type="date" name="endsOn" defaultValue={f?.endsOn ?? ""} /></label>
      </div>
      <label className="checkline"><input className="chk" type="checkbox" name="confirmed" defaultChecked={live} /> I checked this. Messages may use it.</label>
    </>
  );
}

export default async function OfferPage() {
  const c = await requireCtx();
  const admin = c.role === "admin";
  const facts = await listFacts(c.workspaceId);
  const today = dayKey(new Date(requestNow()), c.tz);
  return (
    <>
      <header className="top">
        <div><h1>Offer facts</h1><p>Follow-up messages state terms only from this list.</p></div>
        <div className="acts"><Link className="chip" href="/settings">Back to settings</Link></div>
      </header>

      <section className="panel glass offer">
        <h2 className="title-tip">Facts <Tip>After its last valid day a fact is no longer used until you confirm it again. Days follow {c.tz.replace(/_/g, " ")} time.</Tip></h2>
        {facts.length === 0 && <p className="empty">No facts yet. Until you add some, messages never mention cashback, fees or dates.</p>}
        <div>{facts.map((f) => {
          const state = factState(f, today);
          const [tone, label] = STATE[state];
          return (
            <article key={f.id} className="fact">
              <div className="fact-top"><p>{f.text}</p><span className={`pill ${tone}`}>{label}</span></div>
              <div className="sub">{[ACCOUNT_LABEL[f.account as Account] ?? f.account, f.source ? `Source: ${f.source}` : "No source", f.endsOn ? `Until ${f.endsOn}` : "No end date"].join(" · ")}</div>
              {admin && (
                <details className="reveal"><summary>{state === "live" ? "Change" : "Change or confirm"}</summary>
                  <div className="panel-in">
                    <ActionForm key={`${f.text}|${f.account}|${f.endsOn}|${f.confirmedAt?.getTime()}`} action={saveFactAction} className="panel-in">
                      <Fields f={f} live={state === "live"} /><div><Submit className="chip primary">Save</Submit></div>
                    </ActionForm>
                    <ActionForm action={deleteFactAction}><input type="hidden" name="id" value={f.id} /><Submit className="chip" pendingText="Deleting">Delete</Submit></ActionForm>
                  </div>
                </details>
              )}
            </article>
          );
        })}</div>
      </section>

      {admin ? (
        <>
          <section className="panel glass">
            <h2>Add a fact</h2>
            <ActionForm action={saveFactAction} resetOnOk className="panel-in"><Fields /><div><Submit className="chip primary">Add fact</Submit></div></ActionForm>
          </section>
          <section className="panel glass">
            <h2>Add several at once</h2>
            <ActionForm action={addFactsAction} resetOnOk className="panel-in">
              <label className="field"><span>One per line: who | fact | source | last valid day</span>
                <textarea name="lines" rows={5} required placeholder={"ad spender | Card fee is refunded | Partner deck | 2027-06-30\nnormal | Card fee | |"} /></label>
              <p className="sub title-tip">Lines with a source and end date count as confirmed. <Tip>Who is “everyone”, “ad spender” or “normal”. Write “none” when there is no end date. Any line without a source and an end date is saved as “To confirm”.</Tip></p>
              <div><Submit className="chip primary">Add all</Submit></div>
            </ActionForm>
          </section>
        </>
      ) : <p className="sub">Only the workspace admin can change these.</p>}
    </>
  );
}
