"use client";
import { useState } from "react";
import { usePhoneApp, useSavedTarget } from "@/components/followup/useWaTarget";
import { Tip } from "@/components/Tip";

/** Where Open in WhatsApp opens on this computer. Saved in this browser only, because it depends on the device. */
export function WaTargetSetting() {
  const [target, setTarget] = useSavedTarget();
  const [err, setErr] = useState(false);
  const [app, setApp] = usePhoneApp();
  return (
    <>
    <div className="set-row touch-only">
      <div className="title-tip">On this phone, open
        <Tip>Saved on this phone only. On Android, WhatsApp Business always opens. On iPhone with both apps installed, WhatsApp Business opens first; if iPhone asks, pick Open in WhatsApp Business.</Tip></div>
      <div className="opt sm" role="radiogroup" aria-label="WhatsApp app on this phone">
        {([["app", "WhatsApp"], ["business", "WhatsApp Business"]] as const).map(([v, l]) => (
          <label key={v}><input type="radio" name="wa-phone-app" value={v} checked={app === v} onChange={() => setErr(!setApp(v))} /><span>{l}</span></label>
        ))}
      </div>
    </div>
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
