"use client";

export type PickOption = { value: string; label: string };

/**
 * One line of small choice chips: the first `max` options as chips, the rest in a "More" menu at the end of the same line,
 * so a long list never wraps or scrolls sideways on a phone.
 */
export function ChipPick({ label, name, options, value, onChange, max = 3, disabled, extra, wrap = false }: {
  label: string; name: string; options: PickOption[]; value: string; onChange: (v: string) => void; max?: number; disabled?: boolean;
  /** Let the chips wrap (editing shows every option with its ×). */
  wrap?: boolean;
  /** Shown after each chip's text (the × while editing). */
  extra?: (o: PickOption) => React.ReactNode;
}) {
  const shown = options.slice(0, max), rest = options.slice(max);
  const inRest = rest.some((o) => o.value === value);
  return (
    <div className={`opt xs pick-line${wrap ? " wrap" : ""}`} role="radiogroup" aria-label={label}>
      {shown.map((o) => (
        <label key={o.value} className={extra ? "opt-edit" : undefined}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} disabled={disabled} onChange={() => onChange(o.value)} /><span>{o.label}</span>
          {extra?.(o)}
        </label>
      ))}
      {rest.length > 0 && (
        <select className={`pick-more${inRest ? " on" : ""}`} aria-label={`More: ${label}`} value={inRest ? value : ""} disabled={disabled}
          onChange={(e) => { if (e.target.value) onChange(e.target.value); }}>
          <option value="">More</option>
          {rest.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
    </div>
  );
}
