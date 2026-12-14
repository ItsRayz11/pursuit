"use client";
import { useActionState, useSyncExternalStore } from "react";
import { Briefcase, Radar } from "lucide-react";
import { finishOnboardingAction } from "./actions";

const noop = () => () => {};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function OnboardingForm({ defaultName }: { defaultName: string }) {
  const [state, action, pending] = useActionState(finishOnboardingAction, undefined);
  const tz = useSyncExternalStore(noop, browserZone, () => "UTC");
  return (
    <form action={action} className="authform onb">
      <h1>What are you here for first?</h1>
      <p className="sub">You can switch any time from the menu.</p>
      <fieldset className="choice">
        <legend className="sr">Starting mode</legend>
        <label>
          <input type="radio" name="mode" value="work" required />
          <span><Briefcase size={20} aria-hidden /><b>Find work</b><small>Job feed, application tracker, CV tools.</small></span>
        </label>
        <label>
          <input type="radio" name="mode" value="clients" required />
          <span><Radar size={20} aria-hidden /><b>Find clients</b><small>Hiring companies as leads, with follow-ups.</small></span>
        </label>
      </fieldset>
      <label className="field"><span>Workspace name</span><input type="text" name="name" required maxLength={80} defaultValue={defaultName} /></label>
      <label className="field"><span>Time zone</span><input key={tz} type="text" name="timezone" defaultValue={tz} /></label>
      <p className="err" role="alert">{state?.error}</p>
      <button className="btn" disabled={pending}>{pending ? "Setting up" : "Continue"}</button>
    </form>
  );
}
