import "server-only";
import { notFound } from "next/navigation";
import { desc, eq, ilike, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getCtx, getSession, type Ctx } from "@/lib/session";

/** Platform admins only. Everyone else gets a 404, so the panel's existence is not advertised. */
export async function requirePlatformAdmin(): Promise<Ctx> {
  const c = await getCtx();
  if (!c || c.platformRole !== "admin") notFound();
  return c;
}

/** Same check for server actions, which must not render a 404 page. */
export async function assertPlatformAdmin(): Promise<{ userId: string } | null> {
  const s = await getSession();
  if (!s) return null;
  const [u] = await db.select({ r: schema.user.platformRole, d: schema.user.disabledAt }).from(schema.user).where(eq(schema.user.id, s.user.id));
  return u?.r === "admin" && !u.d ? { userId: s.user.id } : null;
}

export async function platformStats() {
  const [[u], [w], [l], [s], [a]] = await Promise.all([
    db.select({ total: sql<number>`count(*)::int`, week: sql<number>`count(*) filter (where ${schema.user.createdAt} > now() - interval '7 days')::int`, disabled: sql<number>`count(*) filter (where ${schema.user.disabledAt} is not null)::int` }).from(schema.user),
    db.select({ total: sql<number>`count(*)::int` }).from(schema.workspace),
    db.select({ clients: sql<number>`count(*) filter (where ${schema.lead.kind} = 'client')::int`, apps: sql<number>`count(*) filter (where ${schema.lead.kind} = 'application')::int` }).from(schema.lead),
    db.select({ total: sql<number>`count(*)::int`, day: sql<number>`count(*) filter (where ${schema.signal.firstSeenAt} > now() - interval '24 hours')::int` }).from(schema.signal),
    db.select({ today: sql<number>`count(*) filter (where ${schema.aiUsage.day} = to_char(now() at time zone 'utc', 'YYYY-MM-DD'))::int`, platform: sql<number>`count(*) filter (where ${schema.aiUsage.day} = to_char(now() at time zone 'utc', 'YYYY-MM-DD') and ${schema.aiUsage.keySource} = 'platform')::int` }).from(schema.aiUsage),
  ]);
  return { users: u, workspaces: w.total, leads: l, signals: s, ai: a };
}

// Correlated subqueries below name the outer column literally ("user"."id"): in a SELECT list Drizzle renders ${U.id} as a bare
// "id", which a subquery resolves to its own table id. That silently produced wrong counts before.
export async function adminUsers(q: string) {
  const U = schema.user;
  const like = q ? `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
  return db.select({
    id: U.id, name: U.name, email: U.email, role: U.platformRole, disabledAt: U.disabledAt, createdAt: U.createdAt, verified: U.emailVerified,
    workspaces: sql<number>`(select count(*)::int from workspace_member m where m.user_id = "user"."id" and m.active)`,
    lastSeen: sql<Date | null>`(select max(s.updated_at) from session s where s.user_id = "user"."id")`,
  }).from(U).where(like ? or(ilike(U.email, like), ilike(U.name, like)) : undefined).orderBy(desc(U.createdAt)).limit(100);
}

export async function adminWorkspaces() {
  const W = schema.workspace;
  return db.select({
    id: W.id, name: W.name, createdAt: W.createdAt, settings: W.settings,
    owner: sql<string | null>`(select u.email from "user" u where u.id = "workspace"."owner_user_id")`,
    members: sql<number>`(select count(*)::int from workspace_member m where m.workspace_id = "workspace"."id" and m.active)`,
    leads: sql<number>`(select count(*)::int from lead l where l.workspace_id = "workspace"."id")`,
    ai7: sql<number>`(select count(*)::int from ai_usage a where a.workspace_id = "workspace"."id" and a.created_at > now() - interval '7 days')`,
  }).from(W).orderBy(desc(W.createdAt)).limit(100);
}

export async function aiUsageByDay() {
  return db.select({
    day: schema.aiUsage.day,
    platform: sql<number>`count(*) filter (where ${schema.aiUsage.keySource} = 'platform')::int`,
    byok: sql<number>`count(*) filter (where ${schema.aiUsage.keySource} = 'byok')::int`,
    failed: sql<number>`count(*) filter (where not ${schema.aiUsage.ok})::int`,
  }).from(schema.aiUsage).where(sql`${schema.aiUsage.createdAt} > now() - interval '14 days'`).groupBy(schema.aiUsage.day).orderBy(desc(schema.aiUsage.day));
}

export async function recentAudit() {
  return db.select({ at: schema.auditLog.createdAt, action: schema.auditLog.action, entity: schema.auditLog.entity, actor: sql<string | null>`(select u.email from "user" u where u.id = "audit_log"."actor_id")`, ws: sql<string | null>`(select w.name from workspace w where w.id = "audit_log"."workspace_id")` })
    .from(schema.auditLog).orderBy(desc(schema.auditLog.createdAt)).limit(100);
}
