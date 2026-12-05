"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useTransition } from "react";
import { Send, Trash2 } from "lucide-react";
import { chatAction } from "@/app/(app)/documents/extra-actions";
import type { ChatMessage } from "@/lib/career/extras";

const STORE = "pursuit-assistant";
const STARTERS = [
  "What should I add to my CV for the role I want next?",
  "Draft a short cold message to a Web3 founder about a community manager role.",
  "How do I prepare for a remote interview this week?",
];

function loadSaved(): ChatMessage[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "[]");
    return Array.isArray(saved) ? saved.filter((m) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string").slice(-40) : [];
  } catch { return []; }
}

/** The career assistant. The conversation stays in this browser tab (sessionStorage) and is not stored on the server. */
function AssistantInner() {
  const [msgs, setMsgs] = useState<ChatMessage[]>(loadSaved);
  const [text, setText] = useState("");
  const [err, setErr] = useState<{ text: string; key?: boolean } | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sessionStorage.setItem(STORE, JSON.stringify(msgs.slice(-40)));
    end.current?.scrollIntoView({ block: "end", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [msgs]);

  const send = (content: string) => {
    const c = content.trim();
    if (!c || pending) return;
    const next = [...msgs, { role: "user" as const, content: c.slice(0, 8000) }];
    setMsgs(next); setText(""); setErr(null);
    start(async () => {
      // Only the recent turns go to the server (the prompt uses the last 20), each clipped to the server's limit.
      const r = await chatAction(next.slice(-20).map((m) => ({ role: m.role, content: m.content.slice(0, 8000) })));
      if (r.ok) { setMsgs([...next, { role: "assistant", content: r.reply }]); setLeft(r.remainingToday); }
      else setErr({ text: r.error, key: r.needsKey });
    });
  };

  return (
    <section className="panel glass chat" aria-busy={pending}>
      <div className="chat-log" aria-live="polite">
        {msgs.length === 0 && (
          <div style={{ display: "grid", gap: 8 }}>
            <p className="sub">Ask about your job search, CV, outreach or interviews. Answers use your career profile when it is filled in.</p>
            <div className="chips">{STARTERS.map((s) => <button key={s} type="button" className="chip" style={{ textAlign: "left" }} onClick={() => send(s)}>{s}</button>)}</div>
          </div>
        )}
        {msgs.map((m, i) => <div key={i} className={`bubble ${m.role}`}>{m.content}</div>)}
        {pending && <div className="bubble assistant sub">Thinking</div>}
        <div ref={end} />
      </div>
      {err && <p className="err" role="alert">{err.text} {err.key && <Link href="/settings#keys">Add a key</Link>}</p>}
      <form className="chat-form" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <label className="field grow"><span className="sr">Message</span>
          <textarea rows={2} value={text} maxLength={8000} placeholder="Write a message" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
        </label>
        <div className="chips">
          <button className="btn" disabled={pending || !text.trim()}><Send size={16} aria-hidden style={{ verticalAlign: "-3px", marginRight: 6 }} />Send</button>
          {msgs.length > 0 && <button type="button" className="chip" disabled={pending} onClick={() => { setMsgs([]); setErr(null); }}><Trash2 size={16} aria-hidden />Clear</button>}
        </div>
      </form>
      {left !== null && <p className="sub">{left} free AI requests left today.</p>}
    </section>
  );
}

/** Client only: the saved conversation lives in sessionStorage, which the server cannot see. */
export const Assistant = dynamic(() => Promise.resolve(AssistantInner), {
  ssr: false,
  loading: () => <section className="panel glass chat"><p className="sub">Loading the assistant.</p></section>,
});
