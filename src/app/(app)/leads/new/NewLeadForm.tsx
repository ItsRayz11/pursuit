"use client";
import Link from "next/link";
import { LeadLink } from "@/components/LeadLink";
import { useActionState, useState } from "react";
import { parseForm } from "@/lib/followup/form";
import { createLead, type FormState } from "../actions";

type K = "name" | "phone" | "email" | "source" | "campaign" | "ownerId" | "company" | "title" | "website" | "location" | "notes";

/** Fields are controlled on purpose: React resets uncontrolled forms after a server action, which would wipe the input when a duplicate warning comes back. */
export function NewLeadForm({ owners, me, kind, back }: { owners: { id: string; name: string }[]; me: string; kind: "client" | "application"; back: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createLead, undefined);
  const app = kind === "application";
  const [v, setV] = useState<Record<K, string> & { force: boolean }>({
    name: "", phone: "", email: "", source: "", campaign: "", ownerId: me, company: "", title: "", website: "", location: "", notes: "", force: false,
  });
  const bind = (k: K) => ({
    name: k, value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value }),
  });
  const [pasted, setPasted] = useState("");
  const fill = (text: string) => {
    setPasted(text);
    // Only what the message contains. A field it says nothing about keeps what was typed.
    const found = Object.fromEntries(Object.entries(parseForm(text)).filter(([, x]) => x));
    setV((old) => ({ ...old, ...found }));
  };
  return (
    <form action={action} className="panel glass" style={{ maxWidth: 640 }}>
      <h2>{app ? "Track an application" : "Add a lead"}</h2>
      <input type="hidden" name="kind" value={kind} />
      {app ? (
        <>
          <div className="grid2" style={{ gap: 10 }}>
            <label className="field"><span>Company</span><input type="text" required {...bind("company")} onChange={(e) => setV({ ...v, company: e.target.value, name: v.name === v.company ? e.target.value : v.name })} /></label>
            <label className="field"><span>Role</span><input type="text" required {...bind("title")} /></label>
          </div>
          <label className="field"><span>Contact or recruiter name</span><input type="text" required {...bind("name")} placeholder="Defaults to the company" /></label>
          <div className="grid2" style={{ gap: 10 }}>
            <label className="field"><span>Recruiter email</span><input type="email" {...bind("email")} /></label>
            <label className="field"><span>Job post link</span><input type="url" {...bind("website")} placeholder="https://" /></label>
          </div>
          <div className="grid2" style={{ gap: 10 }}>
            <label className="field"><span>Where you found it</span><input type="text" placeholder="LinkedIn, referral, job board" {...bind("source")} /></label>
            <label className="field"><span>Location</span><input type="text" placeholder="Remote, Dubai" {...bind("location")} /></label>
          </div>
        </>
      ) : (
        <>
          <label className="field"><span>Paste the form message (optional)</span>
            <textarea rows={3} value={pasted} onChange={(e) => fill(e.target.value)} placeholder="Full name, phone number, email, in any order" />
            <small className="sub">This fills the fields below. Check them before you save.</small></label>
          <label className="field"><span>Name</span><input type="text" required {...bind("name")} /></label>
          <div className="grid2" style={{ gap: 10 }}>
            <label className="field"><span>Phone or WhatsApp</span><input type="tel" {...bind("phone")} /></label>
            <label className="field"><span>Email</span><input type="email" {...bind("email")} /></label>
          </div>
          <div className="grid2" style={{ gap: 10 }}>
            <label className="field"><span>Company</span><input type="text" {...bind("company")} /></label>
            <label className="field"><span>Website</span><input type="text" placeholder="acme.com" {...bind("website")} /></label>
          </div>
          <div className="grid2" style={{ gap: 10 }}>
            <label className="field"><span>Source</span><input type="text" placeholder="Meta Ads, referral" {...bind("source")} /></label>
            <label className="field"><span>Campaign</span><input type="text" {...bind("campaign")} /></label>
          </div>
        </>
      )}
      <label className="field"><span>Notes</span><textarea rows={3} {...bind("notes")} /></label>
      {owners.length > 0 && (
        <label className="field"><span>Assign to</span>
          <select {...bind("ownerId")}><option value="none">Unassigned</option>{owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
        </label>
      )}
      {state?.error && (
        <p className="err" role="alert">
          {state.error}{" "}
          {state.dupId && (
            <>Open <LeadLink id={state.dupId} style={{ color: "var(--accent)" }}>{state.dupName}</LeadLink>, or{" "}
              <label style={{ cursor: "pointer" }}><input type="checkbox" name="force" value="1" checked={v.force} onChange={(e) => setV({ ...v, force: e.target.checked })} /> add anyway</label>.</>
          )}
        </p>
      )}
      <div className="chips"><button className="btn" disabled={pending}>{pending ? "Saving" : app ? "Save application" : "Save lead"}</button><Link className="chip" href={back}>Cancel</Link></div>
    </form>
  );
}
