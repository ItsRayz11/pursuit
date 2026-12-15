"use client";
import { useRef, useState, useTransition } from "react";
import { Check, ChevronDown } from "lucide-react";
import { ROLE_GROUPS } from "@/lib/roles";
import { saveRolesDirect } from "@/app/(app)/settings/actions";

/** The role checkboxes, grouped, plus a box for the person's own words. Field names: role (repeated) and words. */
export function RoleGrid({ selected, words, onChange }: { selected: string[]; words: string; onChange?: () => void }) {
  return (
    <div className="role-grid">
      {ROLE_GROUPS.map((g) => (
        <fieldset key={g.group} className="role-group">
          <legend>{g.group}</legend>
          {g.roles.map((r) => (
            <label key={r.id} className="role-opt" title={`Matches titles with: ${r.words.map((w) => w.trim()).join(", ")}`}>
              <input type="checkbox" name="role" value={r.id} defaultChecked={selected.includes(r.id)} onChange={onChange} /><span>{r.label}</span>
            </label>
          ))}
        </fieldset>
      ))}
      <label className="field role-words"><span>Other words in the title</span>
        <input type="text" name="words" defaultValue={words} placeholder="tokenomics, web3 marketing, shopify" maxLength={600} onChange={onChange} />
      </label>
    </div>
  );
}

/**
 * Discover and Jobs: a "Roles" filter that opens a panel of checkboxes inside the search form, so the picks go into the
 * address like the other filters. "Save as my roles" stores the current picks, so both pages open on them next time.
 */
export function RoleFilter({ selected, words, saved }: { selected: string[]; words: string; saved: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [count, setCount] = useState(selected.length + (words.trim() ? words.split(",").filter((w) => w.trim()).length : 0));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const recount = () => {
    const d = ref.current; if (!d) return;
    const n = d.querySelectorAll<HTMLInputElement>('input[name="role"]:checked').length;
    const w = (d.querySelector<HTMLInputElement>('input[name="words"]')?.value ?? "").split(",").filter((x) => x.trim()).length;
    setCount(n + w); setMsg(null);
  };
  const save = () => {
    const d = ref.current; if (!d) return;
    const roles = [...d.querySelectorAll<HTMLInputElement>('input[name="role"]:checked')].map((i) => i.value);
    const custom = d.querySelector<HTMLInputElement>('input[name="words"]')?.value ?? "";
    start(async () => { const r = await saveRolesDirect({ roles, custom }); setMsg(r?.error ?? r?.message ?? null); });
  };
  const clear = () => {
    ref.current?.querySelectorAll<HTMLInputElement>('input[name="role"]').forEach((i) => { i.checked = false; });
    const w = ref.current?.querySelector<HTMLInputElement>('input[name="words"]'); if (w) w.value = "";
    recount();
  };
  return (
    <div className="field role-filter">
      <span>Roles{saved && <small className="role-saved"> · yours saved</small>}</span>
      <details ref={ref} className="role-pop">
        <summary className="role-sum"><span>{count ? `${count} selected` : "Any role"}</span><ChevronDown size={16} aria-hidden /></summary>
        <div className="role-panel glass">
          <RoleGrid selected={selected} words={words} onChange={recount} />
          <div className="acts">
            <button type="submit" className="btn sm">Show these</button>
            <button type="button" className="chip sm" onClick={save} disabled={pending}><Check size={15} aria-hidden />{pending ? "Saving" : "Save as my roles"}</button>
            <button type="button" className="chip sm" onClick={clear}>Clear</button>
            {msg && <span className="sub" role="status">{msg}</span>}
          </div>
        </div>
      </details>
    </div>
  );
}
