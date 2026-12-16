import { ActionForm, Submit } from "@/components/ActionForm";
import { CollapseButton } from "@/components/CollapseButton";
import { journeyAction } from "@/app/(app)/actions";
import { NOWS, NOW_LABEL, STAGES, STAGE_LABEL, isStop, moments, rank, type JourneyEvent, type Now, type Stage } from "@/lib/journey";

/** "Interested · Gone quiet": how far they got, and what is happening now. */
export function JourneyPills({ stage, now }: { stage: string; now: string }) {
  const tone = isStop(now) ? "mute" : now === "gone_quiet" || now === "busy" ? "warn" : now === "waiting" ? "" : "acc";
  return (
    <span className="jpills">
      <span className={`pill ${rank(stage) >= rank("first_payment") ? "ok" : "acc"}`}>{STAGE_LABEL[stage as Stage] ?? stage}</span>
      <span className={`pill ${tone || "mute"}`}>{NOW_LABEL[now as Now] ?? now}</span>
    </span>
  );
}

const days = (n: number) => (n === 0 ? "same day" : n === 1 ? "1 day after the form" : `${n} days after the form`);

/** The dated story of a lead, plus a form to correct either label. Corrections are added to the story, never written over it. */
export function JourneyPanel({ leadId, stage, now, reviewNote, history, acquiredAt, tz, write, bare = false, fixHint }: {
  leadId: string; stage: string; now: string; reviewNote: string | null; history: JourneyEvent[]; acquiredAt: Date | null; tz: string; write: boolean; bare?: boolean;
  /** Where to correct the labels when this panel has no form of its own. */
  fixHint?: string;
}) {
  const story = moments(history, acquiredAt);
  const fmt = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: tz, day: "numeric", month: "short", year: "numeric" });
  const body = (
    <>
      {reviewNote && <p className="jreview" role="note"><b>Please check:</b> {reviewNote}{write ? " Fix the stage or status below." : fixHint ? ` ${fixHint}` : ""}</p>}
      <ol className="tl">{story.map((m, i) => (
        <li key={i}><div>{m.label}{m.manual && <span className="sub"> (corrected)</span>}
          <div className="t">{m.at ? fmt(m.at) : "Date unknown"}{m.day !== null && i > 0 ? ` · ${days(m.day)}` : ""}{m.reason ? ` · ${m.reason}` : ""}</div></div></li>
      ))}</ol>
      {write && (
        <ActionForm action={journeyAction} className="panel" key={`${stage}:${now}:${reviewNote ? 1 : 0}`}>
          <input type="hidden" name="leadId" value={leadId} />
          <input type="hidden" name="wasStage" value={stage} /><input type="hidden" name="wasNow" value={now} />
          <div className="jform">
            <label className="field"><span>Stage: how far they got</span><select name="stage" defaultValue={stage}>{STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></label>
            <label className="field"><span>Now: what is happening</span><select name="now" defaultValue={now}>{NOWS.map((n) => <option key={n} value={n}>{NOW_LABEL[n]}</option>)}</select></label>
          </div>
          <label className="field"><span>Reason (optional)</span><input type="text" name="reason" maxLength={300} /></label>
          <p className="sub">“Said no” and “Not a fit” stop follow-ups.</p>
          <div><Submit className="chip primary">Update journey</Submit></div>
        </ActionForm>
      )}
    </>
  );
  return bare ? <div className="tile-body" id="journey">{body}</div> : (
    <section className="panel glass" data-collapsible>
      <div className="sec-head" data-keep><h2>Journey</h2><CollapseButton id="lead-journey" label="journey" /></div>
      {body}
    </section>
  );
}
