import { CollapseButton } from "@/components/CollapseButton";

type Msg = { id: string; direction: string; type: string; text: string | null; status: string | null; error: string | null; at: Date };

/** WhatsApp messages with this lead, as Meta delivered them. Newest at the bottom, like the app. */
export function WaThread({ rows, tz, bare = false }: { rows: Msg[]; tz: string; bare?: boolean }) {
  if (!rows.length) return null;
  const fmt = (d: Date) => d.toLocaleString("en-GB", { timeZone: tz, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
  const list = (
      <ol className="wa-thread">
        {[...rows].reverse().map((m) => (
          <li key={m.id} className={`wa-msg ${m.direction === "in" ? "in" : "out"}`}>
            <span className="wa-text">{m.text ?? <i>{m.type === "audio" ? "Voice note" : m.type === "image" ? "Photo" : m.type === "video" ? "Video" : m.type === "document" ? "File" : "Message"}</i>}</span>
            <span className="wa-meta">{fmt(m.at)}{m.direction !== "out" ? "" : m.status === "failed" ? ` · Not delivered${m.error ? `: ${m.error}` : ""}`
              : m.status === "read" ? " · Read"
              : m.status === "unknown" || m.status === "sending" ? " · Not confirmed by Meta yet" : ""}</span>
          </li>
        ))}
      </ol>
  );
  return bare ? <div className="tile-body" id="whatsapp">{list}</div> : (
    <section className="panel glass" id="whatsapp" data-collapsible>
      <div className="sec-head" data-keep><h2>WhatsApp</h2><CollapseButton id="lead-whatsapp" label="WhatsApp messages" /></div>
      {list}
    </section>
  );
}
