import { ChevronDown } from "lucide-react";

/**
 * A page section that opens and closes (<details>). The summary row is the whole click target and carries a short status,
 * so a closed section still says what is inside. An id lets /settings#keys open the matching section (see OpenFromHash).
 */
export function Fold({ id, title, meta, open, children, className = "" }: {
  id?: string; title: string; meta?: React.ReactNode; open?: boolean; children: React.ReactNode; className?: string;
}) {
  return (
    <details id={id} className={`panel glass fold ${className}`} open={open}>
      <summary>
        <h2>{title}</h2>
        {meta != null && <span className="fold-meta">{meta}</span>}
        <ChevronDown size={18} className="chev" aria-hidden />
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}
