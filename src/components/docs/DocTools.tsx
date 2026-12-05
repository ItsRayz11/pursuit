"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, Download, ScanText, Trash2 } from "lucide-react";
import { deleteDocumentAction } from "@/app/(app)/documents/actions";

export function DocTools({ id, title, content }: { id: string; title: string; content: string }) {
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const download = () => {
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^\w\- ]+/g, "").trim().slice(0, 80) || "document"}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="chips" style={{ marginBottom: 10 }}>
      <button type="button" className="chip" onClick={async () => { await navigator.clipboard.writeText(content); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
        <Copy size={16} aria-hidden />{copied ? "Copied" : "Copy"}
      </button>
      <button type="button" className="chip" onClick={download}><Download size={16} aria-hidden />Download .txt</button>
      <Link className="chip" href={`/documents/ai-check?doc=${id}`}><ScanText size={16} aria-hidden />Check for AI tone</Link>
      <button type="button" className="chip" disabled={pending} onClick={() => { if (confirm("Delete this document?")) start(async () => { await deleteDocumentAction(id); router.push("/documents"); }); }}>
        <Trash2 size={16} aria-hidden />Delete
      </button>
    </div>
  );
}
