"use client";
import { useRef, useState } from "react";
import { ChevronDown, ExternalLink, KeyRound, Trash2 } from "lucide-react";
import { ActionForm, Submit } from "@/components/ActionForm";
import { ModelPicker } from "@/components/ModelPicker";
import { Tip } from "@/components/Tip";
import { deleteDataKeyAction, deleteKeyAction, saveDataKeyAction, saveKeyAction, saveModelAction } from "./actions";

/** Delete asks once more: the key exists only in encrypted form here, so it cannot be brought back. */
function DeleteKey({ provider, del, label }: { provider: string; del: typeof deleteKeyAction; label: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="chip sm danger" onClick={() => setAsking(true)}><Trash2 size={15} aria-hidden />Delete</button>;
  return (
    <ActionForm action={del} className="key-del">
      <input type="hidden" name="provider" value={provider} />
      <span className="sub">Delete the {label} key?</span>
      <Submit className="chip danger" pendingText="Deleting">Yes, delete</Submit>
      <button type="button" className="chip" onClick={() => setAsking(false)}>Keep it</button>
    </ActionForm>
  );
}

/** One AI provider: collapsed to its name and state; open, it shows the key, the model picker and replace/delete. */
export function AiKeyRow({ provider, label, masked, model, defaultModel, keyUrl, canEdit }: {
  provider: string; label: string; masked: string | null; model: string | null; defaultModel: string; keyUrl: string; canEdit: boolean;
}) {
  // One row for a saved key: the key, its current model, and buttons that open the model or key form under it.
  const [mode, setMode] = useState<"model" | "key" | null>(null);
  const replacing = mode === "key";
  const keyRef = useRef<HTMLInputElement>(null);
  const showKeyForm = canEdit && (!masked || replacing);
  const flip = (m: "model" | "key") => setMode((x) => (x === m ? null : m));
  return (
    <details className="cfg-card key-card">
      <summary>
        <h3>{label}</h3>
        {masked ? <span className="key-sum"><code className="num">{masked}</code><span className="sub">{model || defaultModel}</span></span> : null}
        <span className={`pill ${masked ? "ok" : "mute"}`}>{masked ? "Connected" : "Not set"}</span>
        <ChevronDown size={18} className="chev" aria-hidden />
      </summary>
      <div className="cfg-body">
        {masked && canEdit && (
          <div className="key-saved">
            <KeyRound size={16} aria-hidden />
            <code className="num" aria-label={`${label} key, partly hidden`}>{masked}</code>
            <span className="key-model"><span className="sub">Model</span> <b>{model || defaultModel}</b></span>
            <button type="button" className={`chip sm${mode === "model" ? " primary" : ""}`} aria-expanded={mode === "model"} onClick={() => flip("model")}>Change model</button>
            <button type="button" className={`chip sm${mode === "key" ? " primary" : ""}`} aria-expanded={mode === "key"} onClick={() => flip("key")}>Replace key</button>
            <DeleteKey provider={provider} del={deleteKeyAction} label={label} />
          </div>
        )}

        {masked && canEdit && mode === "model" && (
          <ActionForm action={saveModelAction} className="key-form" onOk={() => setMode(null)}>
            <input type="hidden" name="provider" value={provider} />
            <ModelPicker provider={provider} defaultValue={model} placeholder={defaultModel} label={`${label} model`} />
            <Submit className="chip primary" pendingText="Testing">Save model</Submit>
            <button type="button" className="chip" onClick={() => setMode(null)}>Cancel</button>
          </ActionForm>
        )}

        {showKeyForm && (
          <ActionForm action={saveKeyAction} className="key-form" onOk={() => setMode(null)}>
            <input type="hidden" name="provider" value={provider} />
            <input ref={keyRef} type="password" name="key" placeholder={masked ? "Paste the new key" : "Paste key"} autoComplete="new-password"
              aria-label={`${label} key`} required data-1p-ignore data-lpignore="true" />
            <ModelPicker provider={provider} defaultValue={model} placeholder={defaultModel} label={`${label} model`} keyInputRef={keyRef} />
            <Submit className="chip primary" pendingText="Testing">{masked ? "Test and replace" : "Test and save"}</Submit>
            {replacing && <button type="button" className="chip" onClick={() => setMode(null)}>Cancel</button>}
          </ActionForm>
        )}

        {!canEdit && <p className="sub">Only admins and managers can change keys.</p>}
        <a className="key-link" href={keyUrl} target="_blank" rel="noopener noreferrer" title={`Opens the ${label} key page`}>Get an API key<ExternalLink size={13} aria-hidden /></a>
      </div>
    </details>
  );
}

/** One paid data source: name, what it is for, a tip and a link to the provider, then the key. */
export function DataKeyRow({ provider, label, use, hint, url, masked, canEdit }: {
  provider: string; label: string; use: string; hint: string; url: string; masked: string | null; canEdit: boolean;
}) {
  const [replacing, setReplacing] = useState(false);
  return (
    <div className="data-row">
      <div className="data-name">
        <b>{label}</b>
        <Tip label={`About ${label}`}>{hint}</Tip>
        <a className="icon-link" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label} website`} title={`Open ${label}`}><ExternalLink size={14} aria-hidden /></a>
        <span className="tag">{use}</span>
      </div>
      {masked && !replacing ? (
        <div className="data-act">
          <code className="num">{masked}</code>
          {canEdit && <button type="button" className="chip" onClick={() => setReplacing(true)}>Replace</button>}
          {canEdit && <DeleteKey provider={provider} del={deleteDataKeyAction} label={label} />}
        </div>
      ) : canEdit ? (
        <ActionForm action={saveDataKeyAction} className="data-act" onOk={() => setReplacing(false)}>
          <input type="hidden" name="provider" value={provider} />
          <input type="password" name="key" placeholder={provider === "decodo" ? "username:password" : "Paste key"} autoComplete="new-password"
            aria-label={`${label} key`} required data-1p-ignore data-lpignore="true" />
          <Submit className="chip primary" pendingText="Saving">Save</Submit>
          {replacing && <button type="button" className="chip" onClick={() => setReplacing(false)}>Cancel</button>}
        </ActionForm>
      ) : <span className="sub">Not set</span>}
    </div>
  );
}
