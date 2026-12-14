import type { Metadata } from "next";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { requireCtx } from "@/lib/session";
import { PROMPT_TEMPLATES, usableInWriter } from "@/lib/career/templates";
import { CopyButton } from "@/components/CopyButton";
import { Tip } from "@/components/Tip";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Prompt library" };

const GROUPS = [["resume", "Resumes"], ["cv", "Statements and academic CVs"], ["cover_letter", "Cover letters"], ["linkedin", "LinkedIn"]] as const;

/** Writing styles for the CV and cover-letter writer. Each can be used in the writer or copied into any AI tool. */
export default async function PromptsPage() {
  await requireCtx();
  return (
    <>
      <header className="top">
        <div><h1>Prompt library</h1><p className="title-tip">Ready-made writing styles <Tip>Use one in the writer, where it shapes the document without adding anything that is not in your profile, or copy it into another tool.</Tip></p></div>
        <Link className="chip" href="/documents">All documents</Link>
      </header>
      {GROUPS.map(([cat, title]) => {
        const items = PROMPT_TEMPLATES.filter((t) => t.category === cat);
        if (!items.length) return null;
        return (
          <section key={cat} className="panel glass">
            <h2>{title}</h2>
            <ul className="list">{items.map((t) => (
              <li key={t.id} style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
                <div style={{ display: "grid", gap: 4, flex: "1 1 280px", minWidth: 0 }}>
                  <b>{t.name}</b>
                  <span className="sub">{t.description} · tone: {t.tone}</span>
                  <p className="sub" style={{ margin: 0, maxWidth: "70ch" }}>{t.prompt}</p>
                </div>
                <div className="chips" style={{ flex: "none" }}>
                  {usableInWriter(t) && <Link className="chip accent" href={`/documents/new?template=${t.id}`}><Sparkles size={16} aria-hidden />Use in writer</Link>}
                  <CopyButton text={t.prompt} />
                </div>
              </li>
            ))}</ul>
          </section>
        );
      })}
    </>
  );
}
