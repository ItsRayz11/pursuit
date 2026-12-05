/** Run with: INTEGRATION=1 npx vitest run src/lib/ai (needs `npm run db:local`). Providers are mocked: nothing is sent or billed. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("./providers", async (orig) => {
  const real = await orig<typeof import("./providers")>();
  return {
    ...real,
    callProvider: vi.fn(async (provider: string, p: { apiKey: string }) => {
      if (p.apiKey === "bad-key") throw new Error("401 invalid x-api-key");
      return `ok from ${provider}`;
    }),
    platformKeys: () => [{ provider: "anthropic", key: "platform-key", model: "claude-opus-5-5" }],
  };
});

const RUN = process.env.INTEGRATION === "1";
const d = RUN ? describe : describe.skip;

d("AI key resolution and the platform daily cap (database)", () => {
  let ai: typeof import("./index");
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let eq: typeof import("drizzle-orm").eq;
  let ws: string;
  const user = `ai-int-${Date.now()}`;

  beforeAll(async () => {
    process.env.TOKEN_ENCRYPTION_KEY = "integration-test-key-0123456789abcdef";
    process.env.PLATFORM_AI_DAILY_LIMIT = "2";
    ai = await import("./index");
    ({ db, schema } = await import("@/db"));
    ({ eq } = await import("drizzle-orm"));
    await db.insert(schema.user).values({ id: user, name: "AI Int", email: `${user}@test.local` });
    const [w] = await db.insert(schema.workspace).values({ name: "AI int", ownerUserId: user }).returning();
    ws = w.id;
  });
  afterAll(async () => {
    if (!RUN) return;
    await db.delete(schema.workspace).where(eq(schema.workspace.id, ws));
    await db.delete(schema.user).where(eq(schema.user.id, user));
  });

  const run = () => ai.generate({ workspaceId: ws, userId: user, useCase: "cv", system: "s", prompt: "p" });

  it("uses the platform key until the daily limit, then refuses with a clear message", async () => {
    const a = await run();
    const b = await run();
    expect(a.ok && a.keySource).toBe("platform");
    expect(b.ok && b.remainingToday).toBe(0);
    const c = await run();
    expect(c.ok).toBe(false);
    if (!c.ok) { expect(c.needsKey).toBe(true); expect(c.error).toMatch(/2 free AI requests/); }
  });

  it("six requests at once against a limit of 2: exactly 2 run", async () => {
    const [w2] = await db.insert(schema.workspace).values({ name: "AI race", ownerUserId: user }).returning();
    try {
      const rs = await Promise.all(Array.from({ length: 6 }, () => ai.generate({ workspaceId: w2.id, userId: user, useCase: "cv", system: "s", prompt: "p" })));
      expect(rs.filter((r) => r.ok)).toHaveLength(2);
      expect(await ai.platformUsedToday(w2.id)).toBe(2);
    } finally {
      await db.delete(schema.workspace).where(eq(schema.workspace.id, w2.id));
    }
  });

  it("the workspace's own key works past the limit and is never counted against it", async () => {
    const { encryptSecret } = await import("@/lib/crypto");
    await db.insert(schema.providerKey).values({ workspaceId: ws, provider: "openai", encryptedKey: encryptSecret("sk-own"), last4: "-own" });
    const r = await run();
    expect(r.ok && r.keySource).toBe("byok");
    expect(r.ok && r.provider).toBe("openai");
    expect(await ai.platformUsedToday(ws)).toBe(2);
  });

  it("a rejected own key says so instead of failing silently", async () => {
    const { encryptSecret } = await import("@/lib/crypto");
    await db.update(schema.providerKey).set({ encryptedKey: encryptSecret("bad-key") }).where(eq(schema.providerKey.workspaceId, ws));
    const r = await run();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/OpenAI key was rejected/);
  });
});
