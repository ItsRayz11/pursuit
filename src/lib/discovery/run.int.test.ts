/** Run with: INTEGRATION=1 npx vitest run src/lib/discovery (needs `npm run db:local`). Every provider is mocked: nothing is sent or billed. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/websearch", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/websearch")>()),
  callWebSearch: vi.fn(async () => JSON.stringify([
    { companyName: "Acme", signalText: "Acme is hiring a community lead.", sourceUrl: "https://acme.io/jobs", relevance: "high" },
    { companyName: "Nova Labs", signalText: "Nova Labs posted an RFP for growth marketing.", sourceUrl: "https://nova.example/rfp", relevance: "medium", hasExplicitSignal: true },
  ])),
}));
vi.mock("@/lib/ai/providers", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/providers")>()),
  platformKeys: () => [{ provider: "anthropic", key: "platform-key", model: "claude-opus-5-5" }],
}));

const RUN = process.env.INTEGRATION === "1";
const d = RUN ? describe : describe.skip;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

d("web search runs and the collaboration filter (database)", () => {
  let run: typeof import("./run");
  let query: typeof import("@/lib/signals/query");
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let eq: typeof import("drizzle-orm").eq;
  let ws: string;
  const user = `disc-int-${Date.now()}`;
  const tag = `collab-int-${Date.now()}`;

  beforeAll(async () => {
    process.env.TOKEN_ENCRYPTION_KEY = "integration-test-key-0123456789abcdef";
    process.env.PLATFORM_AI_DAILY_LIMIT = "5";
    run = await import("./run");
    query = await import("@/lib/signals/query");
    ({ db, schema } = await import("@/db"));
    ({ eq } = await import("drizzle-orm"));
    const { encryptSecret } = await import("@/lib/crypto");
    await db.insert(schema.user).values({ id: user, name: "Disc Int", email: `${user}@test.local` });
    const [w] = await db.insert(schema.workspace).values({ name: "Disc int", ownerUserId: user }).returning();
    ws = w.id;
    await db.insert(schema.providerKey).values({ workspaceId: ws, provider: "decodo", encryptedKey: encryptSecret("user:secret"), last4: "cret" });
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    if (!RUN) return;
    await db.delete(schema.signal).where(eq(schema.signal.source, tag));
    await db.delete(schema.workspace).where(eq(schema.workspace.id, ws));
    await db.delete(schema.user).where(eq(schema.user.id, user));
  });

  it("stores one run with per-source outcomes, merges the same company across sources, and never lets one source hide another", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.startsWith("https://hn.algolia.com")) return reply({ hits: [
        { objectID: "11", title: "Show HN: Acme – community tools", url: "https://acme.io", points: 12 },
        { objectID: "12", title: "Launch HN: Orbit (YC W26) – DAO payroll", url: "https://orbit.example" },
      ] });
      if (url.startsWith("https://scraper-api.decodo.com")) return reply({ message: "down" }, 502);
      throw new Error(`unexpected fetch ${url}`);
    }));
    const r = await run.runWebSearch({
      workspaceId: ws, userId: user, services: ["community management"],
      query: { keywords: ["dao tooling"], location: "", exclude: [] }, sources: ["hn", "ai", "decodo", "serper"],
    });
    expect(r.status).toBe("partial");
    const byId = Object.fromEntries(r.outcomes.map((o) => [o.source, o]));
    expect(byId.hn.found).toBe(2);
    expect(byId.ai.found).toBe(2);
    expect(byId.decodo.error).toMatch(/502/);
    expect(byId.serper.skipped).toMatch(/Serper/);

    const saved = await run.getRun(ws, r.runId);
    expect(saved?.results.map((x) => x.name).sort()).toEqual(["Acme", "Nova Labs", "Orbit (YC W26)"]);
    expect(saved?.finishedAt).toBeTruthy();
    expect(await run.runsToday(ws)).toBe(1);

    // The AI source went through the platform allowance and was counted.
    const usage = await db.select().from(schema.aiUsage).where(eq(schema.aiUsage.workspaceId, ws));
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ useCase: "web_search", keySource: "platform", ok: true });
  });

  it("a run from another workspace is not readable", async () => {
    const [other] = await db.select({ id: schema.discoveryRun.id }).from(schema.discoveryRun).where(eq(schema.discoveryRun.workspaceId, ws)).limit(1);
    expect(await run.getRun("00000000-0000-0000-0000-000000000000", other.id)).toBeNull();
  });

  it("an unfinished run older than five minutes reads as stale and is closed by the next search", async () => {
    const [old] = await db.insert(schema.discoveryRun).values({ workspaceId: ws, startedBy: user, params: { keywords: ["x"], location: "", exclude: [], sources: ["hn"] }, startedAt: new Date(Date.now() - 10 * 60_000) })
      .returning({ id: schema.discoveryRun.id });
    expect((await run.getRun(ws, old.id))?.stale).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => reply({ hits: [] })));
    await run.runWebSearch({ workspaceId: ws, userId: user, services: [], query: { keywords: ["x"], location: "", exclude: [] }, sources: ["hn"] });
    const after = await run.getRun(ws, old.id);
    expect(after).toMatchObject({ status: "failed", stale: false });
    expect(after?.finishedAt).toBeTruthy();
  });

  it("searches started at the same moment cannot pass the daily cap together", async () => {
    const [w2] = await db.insert(schema.workspace).values({ name: "Disc cap", ownerUserId: user }).returning();
    try {
      await db.insert(schema.discoveryRun).values(Array.from({ length: run.DAILY_RUNS - 1 }, () => ({ workspaceId: w2.id, startedBy: user, status: "success", finishedAt: new Date() })));
      vi.stubGlobal("fetch", vi.fn(async () => reply({ hits: [] })));
      const go = () => run.runWebSearch({ workspaceId: w2.id, userId: user, services: [], query: { keywords: ["x"], location: "", exclude: [] }, sources: ["hn"] });
      const res = await Promise.allSettled([go(), go(), go()]);
      expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect(res.filter((x) => x.status === "rejected" && x.reason instanceof run.DailyLimitError)).toHaveLength(2);
      expect(await run.runsToday(w2.id)).toBe(run.DAILY_RUNS);
    } finally {
      await db.delete(schema.workspace).where(eq(schema.workspace.id, w2.id));
    }
  });

  it("the collaboration filter matches whole words in title or description", async () => {
    const now = new Date();
    await db.insert(schema.signal).values([
      { source: tag, externalId: "a", title: `Ambassador program ${tag}`, company: "Layer", postedAt: now },
      { source: tag, externalId: "b", title: `Backend engineer ${tag}`, company: "Kolkata Tech", description: "Office in Kolkata", postedAt: now },
      { source: tag, externalId: "c", title: `Growth role ${tag}`, company: "Zeta", description: "Run our KOL campaigns", postedAt: now },
    ]);
    const r = await query.searchJobs({ collab: true, q: tag, days: 7 });
    expect(r.rows.map((x) => x.company).sort()).toEqual(["Layer", "Zeta"]);
  });

  it("posts from the collab channels show under collabs only, never in job search or Discover", async () => {
    const { COLLAB_SOURCE_PREFIX } = await import("@/lib/career/opportunities");
    const src = `${COLLAB_SOURCE_PREFIX}${tag}`;
    await db.insert(schema.signal).values({ source: src, externalId: "d", title: `Partnership offer ${tag}`, company: `Chan ${tag}`, postedAt: new Date() });
    try {
      expect((await query.searchJobs({ collab: true, q: tag, days: 7 })).rows.map((x) => x.company)).toContain(`Chan ${tag}`);
      expect((await query.searchJobs({ q: tag, days: 7 })).rows.map((x) => x.company)).not.toContain(`Chan ${tag}`);
      expect((await query.hiringCompanies({ q: tag, days: 7 })).rows.map((x) => x.company)).not.toContain(`Chan ${tag}`);
    } finally {
      await db.delete(schema.signal).where(eq(schema.signal.source, src));
    }
  });
});
