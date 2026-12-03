import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { dbTx } from "@/db/tx";
import { safeEqual } from "@/lib/tokens";
import { claimSecretFrom } from "@/lib/ownerclaim-secret";

/**
 * First platform admin without an email provider. OWNER_EMAIL alone proves nothing until the address is verified, so the owner
 * signs in with any account and enters OWNER_CLAIM_SECRET at /admin-claim. The claim only works while the platform has no
 * active admin, so a leaked secret is useless once the owner is set up.
 */
export const claimSecret = () => claimSecretFrom(process.env.OWNER_CLAIM_SECRET);

async function hasActiveAdmin() {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.user)
    .where(and(eq(schema.user.platformRole, "admin"), isNull(schema.user.disabledAt)));
  return (r?.n ?? 0) > 0;
}

/** True when the claim page should exist at all: a usable secret is set and nobody is platform admin yet. */
export async function claimOpen() {
  return Boolean(claimSecret()) && !(await hasActiveAdmin());
}

export async function claimPlatformAdmin(userId: string, given: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const secret = claimSecret();
  if (!secret || (await hasActiveAdmin())) return { ok: false, error: "This setup step is closed." };
  if (!safeEqual(given.trim(), secret)) return { ok: false, error: "That setup code is wrong." };
  // One claim at a time: the lock makes the "no admin yet" check and the promotion a single step, so two claims cannot both win.
  const done = await dbTx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('pursuit:owner-claim'))`);
    const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.user)
      .where(and(eq(schema.user.platformRole, "admin"), isNull(schema.user.disabledAt)));
    if ((r?.n ?? 0) > 0) return [];
    return tx.update(schema.user).set({ platformRole: "admin" })
      .where(and(eq(schema.user.id, userId), isNull(schema.user.disabledAt)))
      .returning({ id: schema.user.id });
  });
  return done.length ? { ok: true } : { ok: false, error: "This setup step is closed." };
}
