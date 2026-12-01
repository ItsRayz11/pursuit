import { redirect } from "next/navigation";
import { after } from "next/server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { SideNav, TabBar, SignOutButton } from "@/components/Nav";
import { canManage, getCtx, getSession, isPlatformAdmin, myWorkspaces } from "@/lib/session";
import { db, schema } from "@/db";
import { scope } from "@/lib/leads";
import { AutoSync } from "@/components/AutoSync";
import { syncIfStale } from "@/lib/syncstale";
import { refreshSignalsIfStale } from "@/lib/signals/stale";

export const maxDuration = 60;

export default async function AppLayout({ children, modal }: { children: React.ReactNode; modal: React.ReactNode }) {
  const ctx = await getCtx();
  if (!ctx) {
    const s = await getSession();
    if (!s) redirect("/login");
    return (
      <div className="authwrap"><div className="authcard glass">
        <h1 style={{ fontSize: 22 }}>No workspace access</h1>
        <p className="sub">Your account ({s.user.email}) is not an active member of any workspace, or it was disabled. Ask the workspace admin for a new invitation.</p>
        <SignOutButton />
      </div></div>
    );
  }
  if (!ctx.onboarded) redirect("/onboarding");

  const [[o], [u], workspaces] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(schema.followUpTask)
      .innerJoin(schema.lead, eq(schema.lead.id, schema.followUpTask.leadId))
      .where(and(scope(ctx), isNull(schema.lead.closedAt), eq(schema.followUpTask.status, "pending"), sql`${schema.followUpTask.dueAt} < now()`)),
    db.select({ n: sql<number>`count(*)::int` }).from(schema.notification)
      .where(and(eq(schema.notification.memberId, ctx.memberId), isNull(schema.notification.readAt))),
    myWorkspaces(ctx.userId),
  ]);
  // The scheduler only fires every few minutes at best, so opening the app also refreshes stale data in the background.
  // Both jobs have their own overlap locks, so concurrent visitors cannot double-run them.
  after(syncIfStale);
  after(refreshSignalsIfStale);
  const nav = {
    name: ctx.name, role: ctx.role, isManager: canManage(ctx), isAdmin: isPlatformAdmin(ctx), counts: { overdue: o.n, unread: u.n },
    mode: ctx.mode, workspace: { id: ctx.workspaceId, name: ctx.workspaceName }, workspaces,
  };
  return (
    <div className="shell" data-mode={ctx.mode}>
      <a href="#main" className="skip">Skip to content</a>
      <SideNav {...nav} />
      <main className="main" id="main">{children}</main>
      {modal}
      <AutoSync />
      <TabBar {...nav} />
    </div>
  );
}
