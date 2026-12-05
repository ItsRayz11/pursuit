import { afterEach, describe, expect, it, vi } from "vitest";
import { hnProjectName, searchDecodoMaps, searchHackerNews, searchSerperMaps } from "./sources";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

describe("hnProjectName", () => {
  it("takes the name before a spaced dash and keeps hyphenated words whole", () => {
    expect(hnProjectName("Show HN: Acme – fast search for docs")).toBe("Acme");
    expect(hnProjectName("Launch HN: Beta (YC S26) - payroll for DAOs")).toBe("Beta (YC S26)");
    expect(hnProjectName("Show HN: I trained a model to run on-device")).toBe("I trained a model to run on-device");
  });
});

describe("searchHackerNews", () => {
  it("searches exact phrases, drops excluded titles and duplicates", async () => {
    const fetchMock = vi.fn(async () => reply({ hits: [
      { objectID: "1", title: "Show HN: Acme – DAO tooling", url: "https://acme.io", points: 40, num_comments: 3, created_at: "2026-12-01T00:00:00Z" },
      { objectID: "1", title: "Show HN: Acme – DAO tooling", url: "https://acme.io" },
      { objectID: "2", title: "DAO tooling jobs board", url: null },
    ] }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await searchHackerNews({ keywords: ["dao tooling"], location: "", exclude: ["jobs"] });
    expect(r.map((x) => x.name)).toEqual(["Acme"]);
    expect(r[0]).toMatchObject({ website: "https://acme.io", url: "https://news.ycombinator.com/item?id=1" });
    const url = new URL(String((fetchMock.mock.calls[0] as unknown as [string])[0]));
    expect(url.searchParams.get("query")).toBe('"dao tooling"');
    expect(url.searchParams.get("typoTolerance")).toBe("false");
  });
  it("does not take a GitHub or Medium link as the company's website", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ hits: [{ objectID: "9", title: "Show HN: Foo – CLI", url: "https://github.com/foo/foo" }] })));
    const r = await searchHackerNews({ keywords: ["cli"], location: "", exclude: [] });
    expect(r[0]).toMatchObject({ name: "Foo", website: null });
  });
  it("throws on an HTTP error so the run can report it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({}, 503)));
    await expect(searchHackerNews({ keywords: ["x"], location: "", exclude: [] })).rejects.toThrow(/503/);
  });
});

describe("searchSerperMaps", () => {
  it("keeps only businesses without a website", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ places: [
      { title: "Smile Dental", address: "Main St", category: "Dentist", phoneNumber: "+971 4 000", cid: "123" },
      { title: "Big Clinic", website: "https://big.example" },
    ] })));
    const r = await searchSerperMaps({ keywords: ["dentist"], location: "Dubai", exclude: [] }, "k");
    expect(r.map((x) => x.name)).toEqual(["Smile Dental"]);
    expect(r[0]).toMatchObject({ phone: "+971 4 000", url: "https://www.google.com/maps?cid=123" });
  });
  it("leaves out places that mention an excluded term", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ places: [{ title: "Smile Dental Franchise", category: "Dentist" }, { title: "Bright Teeth", category: "Dentist" }] })));
    const r = await searchSerperMaps({ keywords: ["dentist"], location: "", exclude: ["franchise"] }, "k");
    expect(r.map((x) => x.name)).toEqual(["Bright Teeth"]);
  });
});

describe("searchDecodoMaps", () => {
  it("needs username:password", async () => {
    await expect(searchDecodoMaps({ keywords: ["x"], location: "", exclude: [] }, "nocolon")).rejects.toThrow(/username:password/);
  });
  it("reads either result shape and sends basic auth", async () => {
    const fetchMock = vi.fn(async () => reply({ results: [{ content: { results: [{ name: "Agency One", website: "https://a1.example", rating: 4.5 }] } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await searchDecodoMaps({ keywords: ["marketing agency"], location: "Lahore", exclude: [] }, "user:pa:ss");
    expect(r[0]).toMatchObject({ name: "Agency One", website: "https://a1.example" });
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("user:pa:ss").toString("base64")}`);
  });
});
