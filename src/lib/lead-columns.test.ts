import { describe, expect, it } from "vitest";
import { defaultColumns, shownColumns } from "./lead-columns";

describe("lead table columns", () => {
  it("uses the defaults with no cookie or a broken one", () => {
    expect(shownColumns(undefined)).toEqual(defaultColumns());
    expect(shownColumns("not json")).toEqual(defaultColumns());
    expect(shownColumns(encodeURIComponent("[1,2]"))).toEqual(defaultColumns());
  });
  it("keeps the saved choice and gives unsaved columns their default", () => {
    const c = encodeURIComponent(JSON.stringify({ owner: 0, phone: 1 }));
    const shown = shownColumns(c);
    expect(shown).toContain("phone");
    expect(shown).not.toContain("owner");
    expect(shown).toContain("stage"); // not in the cookie: default on
    expect(shown).not.toContain("email"); // not in the cookie: default off
  });
});
