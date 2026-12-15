import { describe, expect, it } from "vitest";
import { cleanWebsite, companyFromRow, guessColumn, parseWorksheet } from "@/lib/sheetparse";
import { isFreeMail, leadDomain } from "@/lib/discovery/enrich";
import { cleanRolePrefs, roleRegex, roleWords } from "@/lib/roles";

describe("company and website columns", () => {
  it("finds common lead-form headers", () => {
    const h = ["id", "full_name", "ad_name", "form_name", "page_name", "company_name", "website", "email"];
    expect(guessColumn(h, "company")).toEqual([5]);
    expect(guessColumn(h, "website")).toEqual([6]);
    expect(guessColumn(["What is your business name?", "Business website URL"], "company")).toEqual([0]);
    expect(guessColumn(["What is your business name?", "Business website URL"], "website")).toEqual([1]);
    expect(guessColumn(["Facebook page link"], "website")).toEqual([0]);
    expect(guessColumn(["id", "full_name", "email"], "company")).toEqual([]);
    expect(guessColumn(["company_size", "company email"], "company")).toEqual([]);
  });
  it("keeps only cells that look like a site", () => {
    expect(cleanWebsite(" acme.pk ")).toBe("acme.pk");
    expect(cleanWebsite("https://fb.com/acme")).toBe("https://fb.com/acme");
    expect(cleanWebsite("no website")).toBeNull();
    expect(cleanWebsite("a@b.com")).toBeNull();
    expect(cleanWebsite("n/a")).toBeNull();
  });
  it("reads them while parsing and from a stored row", () => {
    const t = [["id", "full_name", "phone_number", "company_name", "website"], ["1", "Ali", "+923001234567", "SR Solar", "srsolar.pk"]];
    const r = parseWorksheet(t, { externalId: "id", name: "full_name", contact: ["phone_number"] }, "Asia/Karachi", (s) => new Date(s));
    expect(r.rows[0]).toMatchObject({ company: "SR Solar", website: "srsolar.pk" });
    expect(companyFromRow({ company_name: "SR Solar", website: "no" })).toEqual({ company: "SR Solar", website: null });
    expect(companyFromRow(null)).toEqual({ company: null, website: null });
  });
});

describe("lead domain", () => {
  it("prefers the company's own site, then a work email, never a personal mailbox", () => {
    expect(leadDomain("https://www.acme.io/x", "a@gmail.com")).toBe("acme.io");
    expect(leadDomain("facebook.com/acme", "ali@acme.pk")).toBe("acme.pk");
    expect(leadDomain(null, "srsolarsolutioncompany@gmail.com")).toBeNull();
    expect(isFreeMail("yahoo.com")).toBe(true);
    expect(isFreeMail("acme.com")).toBe(false);
  });
});

describe("roles", () => {
  it("cleans saved roles and builds a whole-word pattern", () => {
    const p = cleanRolePrefs({ roles: ["kol", "nope", "kol"], custom: " Tokenomics , x, web3 growth" });
    expect(p).toEqual({ roles: ["kol"], custom: ["tokenomics", "web3 growth"] });
    const re = roleRegex(roleWords({ roles: ["ai"], custom: [] }))!;
    const js = new RegExp(re.replace(/\\m/g, "\\b").replace(/\\M/g, "\\b"), "i");
    expect(js.test("Senior AI Engineer")).toBe(true);
    expect(js.test("Maintain the website")).toBe(false);
    expect(roleRegex([])).toBeNull();
    const hr = new RegExp(roleRegex(roleWords({ roles: ["hr", "partnerships"], custom: [] }))!.replace(/\\m/g, "\\b").replace(/\\M/g, "\\b"), "i");
    expect(hr.test("Senior Technical Recruiter")).toBe(true);
    expect(hr.test("Head of Partnerships")).toBe(true);
    expect(hr.test("Recruiting Coordinator")).toBe(true);
    expect(hr.test("Solidity Engineer")).toBe(false);
  });
});
