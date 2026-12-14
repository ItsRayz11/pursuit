"use client";
import { useId, useRef, useState, useTransition } from "react";
import { listModelsAction } from "@/app/(app)/settings/actions";

/**
 * A model name box with a searchable list of the models the key can use. The list is read live from the provider the
 * first time the box is focused (with the key typed next to it, or the saved key), so it never goes stale.
 * Typing filters the list; any name can still be typed by hand.
 */
export function ModelPicker({ provider, name = "model", defaultValue, placeholder, keyInputRef, keyInputId, scope = "workspace", label, id: inputId }: {
  provider: string; name?: string; defaultValue?: string | null; placeholder?: string;
  keyInputRef?: React.RefObject<HTMLInputElement | null>; keyInputId?: string; scope?: "workspace" | "platform"; label: string; id?: string;
}) {
  const id = useId();
  const [models, setModels] = useState<string[] | null>(null);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const loadedFor = useRef<string | null>(null);

  const load = () => {
    const keyEl = keyInputRef?.current ?? (keyInputId ? document.getElementById(keyInputId) as HTMLInputElement | null : null);
    const typed = keyEl?.value.trim() ?? "";
    if (loadedFor.current === typed && models) return;
    loadedFor.current = typed;
    start(async () => {
      const r = await listModelsAction(provider, typed || undefined, scope);
      if (r.error) { setNote(r.error); setModels(null); loadedFor.current = null; return; }
      setModels(r.models ?? []);
      setNote(r.models?.length ? `${r.models.length} models. Type to search.` : "The provider gave no model list. Type a model name.");
    });
  };

  return (
    <span className="model-pick">
      <input id={inputId} type="text" name={name} list={`${id}-l`} defaultValue={defaultValue ?? ""} placeholder={placeholder}
        autoComplete="off" spellCheck={false} aria-label={label} aria-describedby={`${id}-n`} onFocus={load} />
      <datalist id={`${id}-l`}>{models?.map((m) => <option key={m} value={m} />)}</datalist>
      <small id={`${id}-n`} className="sub" aria-live="polite">{pending ? "Loading models…" : note}</small>
    </span>
  );
}
