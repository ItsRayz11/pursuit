"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { embeddedSignupAction } from "./whatsapp-actions";

type FBLogin = (cb: (r: { authResponse?: { code?: string } | null }) => void, o: Record<string, unknown>) => void;
type FBSdk = { init: (o: Record<string, unknown>) => void; login: FBLogin };
declare global { interface Window { FB?: FBSdk; fbAsyncInit?: () => void } }

/** Loads Meta's SDK once, the first time someone presses the button. */
function loadSdk(appId: string, version: string): Promise<FBSdk> {
  return new Promise((resolve, reject) => {
    if (window.FB) return resolve(window.FB);
    window.fbAsyncInit = () => { window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version }); resolve(window.FB!); };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/en_US/sdk.js"; s.async = true; s.crossOrigin = "anonymous";
    s.onerror = () => reject(new Error("Meta's signup could not load. Check your connection or ad blocker."));
    document.body.appendChild(s);
  });
}

/**
 * Meta's "Connect with WhatsApp" signup, set to keep the number on the WhatsApp Business app (coexistence).
 * Meta reports the chosen number through a window message and the login callback returns a code; the server needs both.
 */
export function MetaSignup({ appId, configId, version, members, me }: { appId: string; configId: string; version: string; members: { id: string; name: string }[]; me: string }) {
  const [member, setMember] = useState(me);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const got = useRef<{ code?: string; phone?: string; waba?: string }>({});

  /** Runs when both the code and the number have arrived, in whichever order. */
  const finish = () => {
    const { code, phone, waba } = got.current;
    if (!code || !waba) return;
    if (!phone) { setMsg({ ok: false, text: "Meta did not say which number. Connect it with the form below instead." }); return; }
    got.current = {};
    start(async () => {
      try {
        const r = await embeddedSignupAction({ code, phoneNumberId: phone, wabaId: waba, phoneOf: member });
        setMsg({ ok: Boolean(r?.ok), text: r?.message ?? r?.error ?? "Done." });
      } catch { setMsg({ ok: false, text: "The server could not finish the connection. Try again in a minute." }); }
    });
  };

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (!/^https:\/\/([a-z0-9-]+\.)*facebook\.com$/.test(e.origin)) return;
      let d: { type?: string; event?: string; data?: Record<string, string> };
      try { d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
      if (d?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (d.event === "FINISH" || d.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") {
        got.current.phone = d.data?.phone_number_id; got.current.waba = d.data?.waba_id; finish();
      } else if (d.event === "CANCEL") setMsg({ ok: false, text: "Signup closed before the end. Nothing was connected." });
      else if (d.event === "ERROR") setMsg({ ok: false, text: `Meta reported a problem: ${d.data?.error_message ?? "unknown"}` });
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  });

  const go = async () => {
    setMsg(null); got.current = {};
    try {
      const fb = await loadSdk(appId, version);
      fb.login((r) => {
        if (!r.authResponse?.code) { setMsg({ ok: false, text: "Signup closed before the end. Nothing was connected." }); return; }
        got.current.code = r.authResponse.code; finish();
        // The number normally arrives with the code; if Meta never sends it, say so instead of waiting silently.
        setTimeout(() => { if (got.current.code) { got.current = {}; setMsg({ ok: false, text: "Meta did not say which number was picked. Run the signup again, or connect it with the form below." }); } }, 15_000);
      }, {
        config_id: configId, response_type: "code", override_default_response_type: true,
        extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
      });
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };

  return (
    <div className="fbar fbar-lt">
      <label className="field"><span>Whose phone</span><select value={member} onChange={(e) => setMember(e.target.value)}>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <div className="fit"><button type="button" className="btn" disabled={pending} onClick={go}>{pending ? "Connecting" : "Connect with WhatsApp"}</button></div>
      {msg && <p className={msg.ok ? "ok-msg" : "err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </div>
  );
}
