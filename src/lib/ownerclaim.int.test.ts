/**
 * The first-admin claim: only with the right code, only while there is no active platform admin, and only one winner.
 * Existing platform admins in the local test database are demoted for the run and restored afterwards.
 * Run with: INTEGRATION=1 npx vitest run src/lib/ownerclaim
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const RUN = process.env.INTEGRATION === "1";
const d = RUN ? describe : describe.skip;

d("owner claim (database)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let dz: typeof import("drizzle-orm");
  let oc: typeof import("@/lib/ownerclaim");
  const SECRET = "int-claim-secret-0123456789abcdef-xyz"; // gitleaks:allow (test fixture)
  const a = `oc-a-${Date.now()}`, b = `oc-b-${Date.now()}`;
  let demoted: string[] = [];
  const prev = process.env.OWNER_CLAIM_SECRET;

  beforeAll(async () => {
    ({ db, schema } = await import("@/db"));
    dz = await import("drizzle-orm");
    oc = await import("@/lib/ownerclaim");
    demoted = (await db.update(schema.user).set({ platformRole: "user" }).where(dz.eq(schema.user.platformRole, "admin")).returning({ id: schema.user.id })).map((r) => r.id);
    await db.insert(schema.user).values([{ id: a, name: "A", email: `${a}@test.local` }, { id: b, name: "B", email: `${b}@test.local` }]);
  });
  afterAll(async () => {
    if (!RUN) return;
    process.env.OWNER_CLAIM_SECRET = prev;
    await db.delete(schema.user).where(dz.inArray(schema.user.id, [a, b]));
    if (demoted.length) await db.update(schema.user).set({ platformRole: "admin" }).where(dz.inArray(schema.user.id, demoted));
  });
  const role = async (id: string) => (await db.select({ r: schema.user.platformRole }).from(schema.user).where(dz.eq(schema.user.id, id)))[0].r;

  it("is closed without a long enough secret", async () => {
    process.env.OWNER_CLAIM_SECRET = "short";
    expect(await oc.claimOpen()).toBe(false);
    expect(await oc.claimPlatformAdmin(a, "short")).toEqual({ ok: false, error: "This setup step is closed." });
  });

  it("refuses a wrong code and accepts the right one", async () => {
    process.env.OWNER_CLAIM_SECRET = SECRET;
    expect(await oc.claimOpen()).toBe(true);
    expect(await oc.claimPlatformAdmin(a, "nope")).toEqual({ ok: false, error: "That setup code is wrong." });
    expect(await role(a)).toBe("user");
    expect(await oc.claimPlatformAdmin(a, ` ${SECRET} `)).toEqual({ ok: true });
    expect(await role(a)).toBe("admin");
  });

  it("closes once an admin exists, even with the right code", async () => {
    expect(await oc.claimOpen()).toBe(false);
    expect(await oc.claimPlatformAdmin(b, SECRET)).toEqual({ ok: false, error: "This setup step is closed." });
    expect(await role(b)).toBe("user");
  });

  it("two claims at the same moment produce one admin", async () => {
    await db.update(schema.user).set({ platformRole: "user" }).where(dz.eq(schema.user.id, a));
    const r = await Promise.all([oc.claimPlatformAdmin(a, SECRET), oc.claimPlatformAdmin(b, SECRET)]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    const roles = [await role(a), await role(b)];
    expect(roles.filter((x) => x === "admin")).toHaveLength(1);
  });
});
