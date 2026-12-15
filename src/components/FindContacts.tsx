"use client";
import { CollapseButton } from "@/components/CollapseButton";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Check, UserSearch } from "lucide-react";
import { findContactsAction, applyContactAction, type ContactsResult } from "@/app/(app)/leads/contacts-actions";
import { Tip } from "@/components/Tip";

const LABEL: Record<string, string> = { hunter: "Hunter", prospeo: "Prospeo", pdl: "People Data Labs", apollo: "Apollo" };

/** Looks up emails at the lead's company and lets the user put one on the lead. */
export function FindContacts({ leadId, current, bare = false }: { leadId: string; current: string | null; bare?: boolean }) {
  const [pending, start] = useTransition();
  const [res, setRes] = useState<ContactsResult | null>(null);
  const [used, setUsed] = useState<string | null>(current?.toLowerCase() ?? null);
  const [err, setErr] = useState<string | null>(null);
  const lookup = (
    <button type="button" className="chip" disabled={pending} onClick={() => start(async () => { setErr(null); setRes(await findContactsAction(leadId)); })}>
      <UserSearch size={16} aria-hidden />{pending ? "Looking up" : res?.ok ? "Look up again" : "Find contacts"}
    </button>
  );
  const Wrap = bare ? "div" : "section";
  return (
    <Wrap className={bare ? "fc-bare" : "panel glass"} aria-live="polite" data-collapsible={bare ? undefined : true}>
      {bare ? <div className="acts">{lookup}</div> : (
        <div className="panel-head" data-keep>
          <h2>Contacts</h2>
          <div className="acts">{lookup}<CollapseButton id="lead-contacts" label="contacts" /></div>
        </div>
      )}
      {!res && <p className="sub title-tip">Founder and marketing emails at this company <Tip>Finds the company&apos;s website from the lead (website, sheet row, or a work email), or by searching its name with Serper, then asks the contact providers connected in Settings. Each lookup may spend your credits with them.</Tip></p>}
      {res && !res.ok && <p className="err" role="alert">{res.error} {res.needsKey && <Link href="/settings#data-keys">Open Settings</Link>}</p>}
      {res?.ok && (
        <>
          {res.contacts.length === 0 ? <p className="sub">No decision-maker emails found at {res.domain}.</p> : (
            <ul className="list">{res.contacts.map((p) => {
              const on = used === p.email.toLowerCase();
              return (
                <li key={p.email}>
                  <div><b>{p.name}</b><span className="sub">{[p.title, p.email, LABEL[p.provider], !p.verified && "unverified"].filter(Boolean).join(" · ")}</span></div>
                  {on ? <span className="chip saved"><Check size={16} aria-hidden />On this lead</span> : (
                    <button type="button" className="chip accent" disabled={pending} onClick={() => start(async () => {
                      const r = await applyContactAction(leadId, p);
                      if (r.ok) { setUsed(p.email.toLowerCase()); setErr(null); } else setErr(r.error ?? "Could not save.");
                    })}>Use this email</button>
                  )}
                </li>
              );
            })}</ul>
          )}
          {res.notes.map((n) => <p key={n} className="sub">{n}</p>)}
        </>
      )}
      {err && <p className="err" role="alert">{err}</p>}
    </Wrap>
  );
}
