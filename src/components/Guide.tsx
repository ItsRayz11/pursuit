import { CircleHelp } from "lucide-react";

/**
 * One short line of what something is for, and a "How to set up" link that opens the full steps (with clickable links)
 * underneath. Keeps panels short: the long text is one click away instead of always on screen. Works without JavaScript.
 */
export function Guide({ what, label = "How to set up", children }: { what?: React.ReactNode; label?: string; children: React.ReactNode }) {
  return (
    <div className="guide-row">
      {what && <p className="cfg-what">{what}</p>}
      <details className="guide">
        <summary><CircleHelp size={15} aria-hidden />{label}</summary>
        <div className="guide-body">{children}</div>
      </details>
    </div>
  );
}

/** A link that opens in a new tab, for guides. */
export const Ext = ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;

/** Numbered steps inside a Guide. */
export const Steps = ({ items }: { items: React.ReactNode[] }) => <ol className="cfg-steps">{items.map((x, i) => <li key={i}>{x}</li>)}</ol>;
