"use client";
import { useEffect, useRef, useState } from "react";
import { Mail, MessageCircle, Phone } from "lucide-react";

/**
 * The follow-up schedule told as a pinned tour: the step at mid-screen lights up and the lead card beside it advances.
 * Times and labels are the engine's defaults (lib/schedule.ts: first contact, +24 h, +48 h, final at +72 h; a late task goes to a
 * manager after 2 h). The company and person on the card are an example.
 */
const STEPS = [
  { when: "Day 0", title: "First contact", body: "You apply or send the first message. The clock starts." },
  { when: "+24 h", title: "24H follow-up", body: "It shows up in today's list, with the channel ready: WhatsApp, email or a call." },
  { when: "+48 h", title: "48H follow-up", body: "Late by two hours? It goes to a manager, not into a gap." },
  { when: "+72 h", title: "Final follow-up", body: "One last try, then you record a clear outcome." },
] as const;

const LOG = [
  { icon: MessageCircle, text: "WhatsApp sent", when: "Mon 10:04" },
  { icon: Mail, text: "Email sent", when: "Tue 10:15" },
  { icon: Phone, text: "Call, no answer", when: "Wed 12:20" },
  { icon: MessageCircle, text: "Replied: “Can we talk Friday?”", when: "Thu 09:41" },
];

export function PursuitTour() {
  const [k, setK] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const items = Array.from(list.children) as HTMLElement[];
    let raf = 0;
    const tick = () => {
      raf = 0;
      const mid = innerHeight * 0.5;
      let next = 0;
      items.forEach((el, i) => { if (el.getBoundingClientRect().top <= mid) next = i; });
      setK(next);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(tick); };
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    tick();
    return () => { removeEventListener("scroll", onScroll); removeEventListener("resize", onScroll); if (raf) cancelAnimationFrame(raf); };
  }, []);

  const replied = k === 3;
  return (
    <div className="tour">
      <ol className="tour-steps" ref={listRef}>
        {STEPS.map((s, i) => (
          <li key={s.title} className={i === k ? "on" : ""} aria-current={i === k ? "step" : undefined}>
            <span className="tour-when num">{s.when}</span>
            <div><h3>{s.title}</h3><p>{s.body}</p></div>
          </li>
        ))}
      </ol>
      <div className="tour-stage" aria-hidden>
        <div className="lcard">
          <div className="lcard-top">
            <div className="lcard-who"><b>Harbor &amp; Pine</b><span>Sara K., Head of Talent · hiring 4 engineers</span></div>
            <span className={`pill ${replied ? "ok" : k === 2 ? "crit" : "warn"}`}>
              {replied ? "Replied" : k === 2 ? "48H follow-up · 2 h late" : k === 1 ? "24H follow-up · due 10:00" : "First contact · today"}
            </span>
          </div>
          <div className="lcard-track" style={{ "--k": k } as React.CSSProperties}>
            {STEPS.map((s, i) => (
              <span key={s.title} className={i < k || (replied && i === k) ? "done" : i === k ? "now" : ""}><i /><em className="num">{s.when}</em></span>
            ))}
          </div>
          <ul className="lcard-log">
            {LOG.map((l, i) => {
              const Icon = l.icon;
              return (
                <li key={l.text} className={i <= k ? "in" : ""}>
                  <Icon size={15} strokeWidth={1.9} /><span>{l.text}</span><time className="num">{l.when}</time>
                </li>
              );
            })}
          </ul>
          <div className={`lcard-esc ${k === 2 ? "in" : ""}`}>Sent to your manager: 48H follow-up is 2 h late</div>
        </div>
      </div>
    </div>
  );
}
