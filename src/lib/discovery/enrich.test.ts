import { afterEach, describe, expect, it, vi } from "vitest";
import { domainOf, findContacts, isDecisionMaker, isSharedHost } from "./enrich";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

describe("domainOf", () => {
  it("normalizes links and rejects non-domains", () => {
    expect(domainOf("https://www.Acme.io/careers")).toBe("acme.io");
    expect(domainOf("acme.io")).toBe("acme.io");
    expect(domainOf("localhost")).toBeNull();
    expect(domainOf("")).toBeNull();
  });
});

describe("isDecisionMaker", () => {
  it("keeps founders and marketing leads, and people with no title", () => {
    expect(isDecisionMaker("Co-Founder & CEO")).toBe(true);
    expect(isDecisionMaker("Head of Growth")).toBe(true);
    expect(isDecisionMaker("")).toBe(true);
    expect(isDecisionMaker("Junior QA tester")).toBe(false);
  });
});

describe("findContacts", () => {
  it("keeps only verified emails, merges duplicates, and reports a failing provider without hiding others", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.startsWith("https://api.hunter.io")) return reply({ data: { emails: [
        { value: "sara@acme.io", first_name: "Sara", last_name: "Khan", position: "CEO", verification: { status: "valid" } },
        { value: "guess@acme.io", position: "Founder", verification: { status: "accept_all" } },
        { value: "dev@acme.io", position: "Backend engineer", verification: { status: "valid" } },
      ] } });
      if (url.startsWith("https://api.prospeo.io")) return reply({ error: false, response: { email_list: [
        { email: "SARA@acme.io", full_name: "Sara Khan", job_title: "CEO", email_status: "VALID" },
        { email: "omar@acme.io", full_name: "Omar", job_title: "Head of Marketing", email_status: "VALID" },
      ] } });
      if (url.startsWith("https://api.peopledatalabs.com")) return reply({}, 500);
      throw new Error(`unexpected ${url}`);
    }));
    const r = await findContacts("acme.io", { hunter: "h", prospeo: "p", pdl: "d" });
    expect(r.contacts.map((c) => c.email)).toEqual(["sara@acme.io", "omar@acme.io"]);
    expect(r.outcomes.find((o) => o.provider === "pdl")?.error).toMatch(/500/);
    expect(r.outcomes.find((o) => o.provider === "hunter")?.error).toBeUndefined();
  });
  it("asks nobody when no key is connected", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await findContacts("acme.io", {})).toEqual({ contacts: [], outcomes: [] });
    expect(f).not.toHaveBeenCalled();
  });
  it("reveals only Apollo's first match", async () => {
    const f = vi.fn(async (url: string) => url.includes("mixed_people")
      ? reply({ people: [{ id: "p1", title: "Founder" }, { id: "p2" }] })
      : reply({ person: { first_name: "Lee", last_name: "Park", title: "Founder", email: "lee@acme.io", email_status: "verified" } }));
    vi.stubGlobal("fetch", f);
    const r = await findContacts("acme.io", { apollo: "a" });
    expect(r.contacts).toEqual([{ name: "Lee Park", title: "Founder", email: "lee@acme.io", provider: "apollo", verified: true }]);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("drops shared inboxes that have no title, but keeps a titled person", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ data: [
      { work_email: "info@acme.io", job_title: "" },
      { work_email: "sales@acme.io", job_title: "Head of Sales", first_name: "Kim", last_name: "Lo" },
    ] })));
    const r = await findContacts("acme.io", { pdl: "d" });
    expect(r.contacts.map((c) => c.email)).toEqual(["sales@acme.io"]);
  });
  it("drops Apollo emails that are locked or not verified, and marks PDL emails unverified", async () => {
    for (const person of [{ title: "CEO", email: "email_not_unlocked@acme.io", email_status: "verified" }, { title: "CEO", email: "ceo@acme.io", email_status: "guessed" }]) {
      vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("mixed_people") ? reply({ people: [{ id: "p1" }] }) : reply({ person })));
      expect((await findContacts("acme.io", { apollo: "a" })).contacts).toEqual([]);
    }
    vi.stubGlobal("fetch", vi.fn(async () => reply({ data: [{ work_email: "kim@acme.io", job_title: "Founder" }] })));
    expect((await findContacts("acme.io", { pdl: "d" })).contacts[0]).toMatchObject({ email: "kim@acme.io", verified: false });
  });
});

describe("isSharedHost", () => {
  it("flags code hosts, blogs and social sites, not a company's own domain", () => {
    for (const d of ["github.com", "foo.github.io", "medium.com", "x.com", "news.ycombinator.com"]) expect(isSharedHost(d), d).toBe(true);
    for (const d of ["acme.io", "mygithub.com", "notgithub.io"]) expect(isSharedHost(d), d).toBe(false);
  });
});
