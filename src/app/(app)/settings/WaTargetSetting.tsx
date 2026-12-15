"use client";
import { useState } from "react";
import { useSavedTarget } from "@/components/followup/useWaTarget";
import { Tip } from "@/components/Tip";

/** Where Open in WhatsApp opens on this computer. Saved in this browser only, because it depends on the device. */
export function WaTargetSetting() {
  const [target, setTarget] = useSavedTarget();
  const [err, setErr] = useState(false);
  return (
    <>
    <p className="sub touch-only">On this phone, Open in WhatsApp opens the WhatsApp app.</p>
    <div className="set-row mouse-only">
      <div className="title-tip">On this computer, open WhatsApp in
        <Tip>Phones always open the WhatsApp app. WhatsApp Desktop opens only if it is installed on this computer.</Tip></div>
      <div className="opt sm" role="radiogroup" aria-label="Open WhatsApp in">
        {([["web", "WhatsApp Web"], ["desktop", "WhatsApp Desktop app"]] as const).map(([v, l]) => (
          <label key={v}><input type="radio" name="wa-target" value={v} checked={target === v} onChange={() => setErr(!setTarget(v))} /><span>{l}</span></label>
        ))}
      </div>
      {err && <p className="err" role="alert">This browser does not let Pursuit save the choice, so WhatsApp Web is used.</p>}
    </div>
    </>
  );
}
