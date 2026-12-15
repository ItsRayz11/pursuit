"use client";
import { useRef, useState, useTransition } from "react";
import { ExternalLink, KeyRound, PlugZap, Trash2, Wand2 } from "lucide-react";
import { ActionForm, Submit } from "@/components/ActionForm";
import { ModelPicker } from "@/components/ModelPicker";
import { savePlatformAiAction, testSettingsGroupAction } from "./actions";

/** Checks a saved service live (see testSettingsGroupAction) and says whether it works. */
export function TestButton({ group, note }: { group: string; note?: string }) {
  const [pending, start] = useTransition();
  const [res, setRes] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <span className="test-btn">
      <button type="button" className="chip" disabled={pending} title={note} onClick={() => start(async () => setRes(await testSettingsGroupAction(group)))}>
        <PlugZap size={15} aria-hidden />{pending ? "Testing" : "Test"}
      </button>
      {res && <span className={`pill ${res.ok ? "ok" : "crit"} test-res`} role="status">{res.message}</span>}
    </span>
  );
}

/** Fills a field with a long random value (the WhatsApp verify token is any secret text both sides share). */
export function GenerateToken({ target }: { target: string }) {
  return (
    <button type="button" className="chip sm" onClick={() => {
      const el = document.getElementById(target) as HTMLInputElement | null;
      if (!el) return;
      const b = new Uint8Array(24); crypto.getRandomValues(b);
      el.value = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
      el.type = "text"; el.focus(); el.select();
    }}><Wand2 size={14} aria-hidden />Generate</button>
  );
}

/**
 * One platform AI provider, laid out like the workspace keys in Settings: the saved key (partly hidden) and model, with
 * Change model, Replace key and Delete. A key set on the host can only be changed there.
 */
export function PlatformAiRow({ provider, label, source, last4, model, defaultModel, keyUrl }: {
  provider: string; label: string; source: "host" | "admin" | null; last4: string; model: string | null; defaultModel: string; keyUrl: string;
}) {
  const [mode, setMode] = useState<"model" | "key" | "delete" | null>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const flip = (m: "model" | "key" | "delete") => setMode((x) => (x === m ? null : m));
  const saved = source !== null;
  const showKeyForm = source !== "host" && (!saved || mode === "key");
  return (
    <div className="cfg-card key-card ai-row">
      <div className="ai-row-head">
        <h3>{label}</h3>
        {saved && <code className="num">••••{last4}</code>}
        {saved && <span className="sub">{model || defaultModel}</span>}
        <span className={`pill ${saved ? "ok" : "mute"}`}>{source === "host" ? "Set on the host" : saved ? "Connected" : "Not set"}</span>
      </div>
      {saved && source === "admin" && (
        <div className="key-saved">
          <KeyRound size={16} aria-hidden />
          <button type="button" className={`chip sm${mode === "model" ? " primary" : ""}`} aria-expanded={mode === "model"} onClick={() => flip("model")}>Change model</button>
          <button type="button" className={`chip sm${mode === "key" ? " primary" : ""}`} aria-expanded={mode === "key"} onClick={() => flip("key")}>Replace key</button>
          <button type="button" className="chip sm danger" onClick={() => flip("delete")}><Trash2 size={15} aria-hidden />Delete</button>
        </div>
      )}
      {mode === "delete" && (
        <ActionForm action={savePlatformAiAction} className="key-del" onOk={() => setMode(null)}>
          <input type="hidden" name="provider" value={provider} /><input type="hidden" name="remove" value="1" />
          <span className="sub">Delete the {label} key? Workspaces without their own key stop using it.</span>
          <Submit className="chip danger" pendingText="Deleting">Yes, delete</Submit>
          <button type="button" className="chip" onClick={() => setMode(null)}>Keep it</button>
        </ActionForm>
      )}
      {saved && mode === "model" && (
        <ActionForm action={savePlatformAiAction} className="key-form" onOk={() => setMode(null)}>
          <input type="hidden" name="provider" value={provider} />
          <ModelPicker provider={provider} defaultValue={model} placeholder={defaultModel} label={`${label} model`} scope="platform" />
          <Submit className="chip primary" pendingText="Testing">Test and save model</Submit>
          <button type="button" className="chip" onClick={() => setMode(null)}>Cancel</button>
        </ActionForm>
      )}
      {showKeyForm && (
        <ActionForm action={savePlatformAiAction} className="key-form" onOk={() => setMode(null)}>
          <input type="hidden" name="provider" value={provider} />
          <input ref={keyRef} type="password" name="key" placeholder={saved ? "Paste the new key" : "Paste key"} autoComplete="new-password"
            aria-label={`${label} key`} required data-1p-ignore data-lpignore="true" />
          <ModelPicker provider={provider} defaultValue={model} placeholder={defaultModel} label={`${label} model`} keyInputRef={keyRef} scope="platform" />
          <Submit className="chip primary" pendingText="Testing">{saved ? "Test and replace" : "Test and save"}</Submit>
          {mode === "key" && <button type="button" className="chip" onClick={() => setMode(null)}>Cancel</button>}
        </ActionForm>
      )}
      <a className="key-link" href={keyUrl} target="_blank" rel="noopener noreferrer">Get an API key<ExternalLink size={13} aria-hidden /></a>
    </div>
  );
}
