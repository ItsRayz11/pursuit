"use client";
import { useFormStatus } from "react-dom";

/** An on/off switch that submits its form. Shows the new position while the server saves it. */
export function Switch({ on, label }: { on: boolean; label: string }) {
  const { pending } = useFormStatus();
  const shown = pending ? !on : on;
  return (
    <button type="submit" role="switch" aria-checked={shown} aria-label={label} aria-busy={pending} disabled={pending} className={`gs-switch${shown ? " on" : ""}`}>
      <span className="gs-knob" aria-hidden="true" />
    </button>
  );
}
