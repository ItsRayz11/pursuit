import { AlertTriangle } from "lucide-react";
import { Tip } from "@/components/Tip";

/** One short warning line the user must see; the reason, if any, sits behind an (i) so the line stays short. */
export function Warn({ children, why, className }: { children: React.ReactNode; why?: React.ReactNode; className?: string }) {
  return (
    <p className={`warn-line${className ? ` ${className}` : ""}`} role="note">
      <AlertTriangle size={15} aria-hidden="true" />
      <span>{children}</span>
      {why && <Tip label="Why">{why}</Tip>}
    </p>
  );
}
