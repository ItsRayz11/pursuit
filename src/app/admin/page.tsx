import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { requirePlatformAdmin, adminUsers, adminWorkspaces, aiUsageByDay, platformStats, recentAudit } from "@/lib/admin";
import { lastIngestRuns, type SourceResult } from "@/lib/signals/refresh";
import { platformDailyLimit } from "@/lib/ai";
import { sheetHealth, type SheetHealth } from "@/lib/sheethealth";
import { ActionForm, Submit } from "@/components/ActionForm";
import { RunIngestButton } from "./RunIngestButton";
import { SettingsPanel } from "./SettingsPanel";
import { setPlatformRoleAction, setSheetSyncAction, setUserDisabledAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin", robots: { index: false } };

const fmt = (d: Date | null | undefined) => (d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "–");

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePlatformAdmin();
  const q = String((await searchParams).q ?? "").slice(0, 100);
  const [stats, users, workspaces, usage, audit, runs] = await Promise.all([platformStats(), adminUsers(q), adminWorkspaces(), aiUsageByDay(), recentAudit(), lastIngestRuns(8)]);
  const sheets = await sheetHealth(workspaces.map((w) => w.id));
  const sheetsOf = (id: string) => sheets.filter((x) => x.workspaceId === id);
  const last = runs.find((r) => r.finishedAt);
  const results = (last?.results ?? []) as SourceResult[];

  return (
    <div className="shell adm" style={{ gridTemplateColumns: "1fr" }}>
      <main className="main">
        <header className="top">
          <div><h1>Admin</h1><p>Platform overview for Pursuit. Visible only to platform admins.</p></div>
          <Link className="chip" href="/"><ArrowLeft size={16} aria-hidden />Back to the app</Link>
        </header>

        <section className="metrics" aria-label="Platform numbers">
          {[
            ["Users", stats.users.total, `${stats.users.week} new this week, ${stats.users.disabled} disabled`],
            ["Workspaces", stats.workspaces, "Personal and team"],
            ["Records", stats.leads.clients + stats.leads.apps, `${stats.leads.clients} leads, ${stats.leads.apps} applications`],
            ["Job posts", stats.signals.total, `${stats.signals.day} new in 24 h`],
            ["AI requests today", stats.ai.today, `${stats.ai.platform} on platform keys (limit ${platformDailyLimit()} per workspace)`],
          ].map(([l, v, s]) => (
            <div key={String(l)} className="metric glass"><span className="m-body"><span className="label">{l}</span><span className="v num">{Number(v).toLocaleString("en-US")}</span><span className="s">{s}</span></span></div>
          ))}
        </section>

        <SettingsPanel />

        <details className="panel glass fold">
          <summary>
            <h2>Job sources</h2>
            <span className="fold-meta">{results.length ? `${results.filter((r) => !r.error && !r.skipped).length} working, ${results.filter((r) => r.error).length} failing, ${results.filter((r) => r.skipped).length} need a key` : "No refresh yet"}</span>
            <ChevronDown size={18} className="chev" aria-hidden />
          </summary>
          <div className="panel-head"><p className="sub">Last refresh {last ? `${fmt(last.finishedAt)} (${last.trigger}), ${last.stored} stored, status ${last.status}` : "never"}.</p><RunIngestButton /></div>
          <div className="tblwrap"><table>
            <thead><tr><th>Source</th><th>Found</th><th>Stored</th><th>Time</th><th>Result</th></tr></thead>
            <tbody>{results.length === 0 && <tr><td colSpan={5} className="sub">No refresh has finished yet. Press Refresh now, or wait for the scheduled worker.</td></tr>}{results.map((r) => (
              <tr key={r.source}><td>{r.source}</td><td className="num">{r.found}</td><td className="num">{r.stored}</td><td className="num">{(r.ms / 1000).toFixed(1)} s</td>
                <td>{r.error ? <span className="status-bad">{r.error}</span> : r.skipped ? <span className="status-skip">{r.skipped}</span> : <span className="status-ok">OK</span>}</td></tr>
            ))}</tbody>
          </table></div>
        </details>

        <section className="panel glass">
          <div className="panel-head"><h2>Users</h2>
            <form action="/admin" role="search"><input type="search" name="q" defaultValue={q} placeholder="Search email or name" aria-label="Search users" style={{ minHeight: 40 }} /></form>
          </div>
          <div className="tblwrap"><table>
            <thead><tr><th>User</th><th>Joined</th><th>Last active</th><th>Workspaces</th><th>Role</th><th>Status</th><th></th></tr></thead>
            <tbody>{users.map((u) => (
              <tr key={u.id}>
                <td><b>{u.name}</b><div className="sub">{u.email}{u.verified ? "" : " · unverified"}</div></td>
                <td>{fmt(u.createdAt)}</td><td>{fmt(u.lastSeen)}</td><td className="num">{u.workspaces}</td>
                <td>{u.role === "admin" ? <span className="pill acc">Admin</span> : "User"}</td>
                <td>{u.disabledAt ? <span className="pill crit">Disabled</span> : <span className="pill ok">Active</span>}</td>
                <td>{u.id !== me.userId && (
                  <div className="chips">
                    <ActionForm action={setUserDisabledAction}><input type="hidden" name="userId" value={u.id} /><input type="hidden" name="disable" value={u.disabledAt ? "0" : "1"} /><Submit className="chip" pendingText="...">{u.disabledAt ? "Enable" : "Disable"}</Submit></ActionForm>
                    <ActionForm action={setPlatformRoleAction}><input type="hidden" name="userId" value={u.id} /><input type="hidden" name="role" value={u.role === "admin" ? "user" : "admin"} /><Submit className="chip" pendingText="...">{u.role === "admin" ? "Remove admin" : "Make admin"}</Submit></ActionForm>
                  </div>
                )}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>

        <section className="panel glass">
          <h2>Workspaces</h2>
          <div className="tblwrap"><table>
            <thead><tr><th>Workspace</th><th>Owner</th><th>Members</th><th>Records</th><th>AI (7 d)</th><th>Sheet sync</th><th>Sheet health</th></tr></thead>
            <tbody>{workspaces.map((w) => {
              const on = Boolean((w.settings as { sheetsServiceAccount?: boolean } | null)?.sheetsServiceAccount);
              return (
                <tr key={w.id}>
                  <td><b>{w.name}</b><div className="sub">{fmt(w.createdAt)}</div></td><td>{w.owner ?? "–"}</td>
                  <td className="num">{w.members}</td><td className="num">{w.leads}</td><td className="num">{w.ai7}</td>
                  <td><ActionForm action={setSheetSyncAction}><input type="hidden" name="workspaceId" value={w.id} /><input type="hidden" name="on" value={on ? "0" : "1"} /><Submit className={`chip ${on ? "saved" : ""}`} pendingText="...">{on ? "Allowed" : "Allow"}</Submit></ActionForm></td>
                  <td><SheetCell list={sheetsOf(w.id)} /></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </section>

        <div className="grid2">
          <section className="panel glass">
            <h2>AI usage, last 14 days</h2>
            {usage.length === 0 ? <p className="sub">No AI requests yet.</p> : (
              <table><thead><tr><th>Day</th><th>Platform</th><th>Own keys</th><th>Failed</th></tr></thead>
                <tbody>{usage.map((u) => <tr key={u.day}><td>{u.day}</td><td className="num">{u.platform}</td><td className="num">{u.byok}</td><td className="num">{u.failed}</td></tr>)}</tbody></table>
            )}
          </section>
          <section className="panel glass">
            <h2>Recent activity</h2>
            <ul className="list">{audit.map((a, i) => <li key={i}><div>{a.action}<span className="sub">{a.actor ?? "system"} · {a.ws ?? ""}</span></div><span className="sub">{fmt(a.at)}</span></li>)}</ul>
          </section>
        </div>
      </main>
    </div>
  );
}

const PILL: Record<SheetHealth["state"], [string, string]> = { ok: ["ok", "Healthy"], importing: ["acc", "Importing"], stalled: ["warn", "Not syncing"], error: ["crit", "Needs attention"] };

function SheetCell({ list }: { list: SheetHealth[] }) {
  if (!list.length) return <span className="sub">No sheets</span>;
  return (
    <ul className="list tight">
      {list.map((x) => {
        const [tone, text] = PILL[x.state];
        return (
          <li key={x.id} title={x.reason ?? undefined}>
            <div>{x.title}{x.unmatchedOwners > 0 && <span className="sub">{x.unmatchedOwners} owner name{x.unmatchedOwners === 1 ? "" : "s"} unmatched</span>}{x.reason && <span className="sub">{x.reason}</span>}</div>
            <span className={`pill ${tone}`}>{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
