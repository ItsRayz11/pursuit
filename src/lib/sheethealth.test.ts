import { describe, expect, it } from "vitest";
import { sheetState } from "./sheethealth";

const now = Date.UTC(2026, 11, 13, 12);
const ago = (min: number) => new Date(now - min * 60_000);
const base = { healthy: true, liveTabs: 1, now };

describe("sheetState", () => {
  it("is ok after a clean run", () => expect(sheetState({ ...base, jobStatus: "success", jobStartedAt: ago(2) })).toBe("ok"));
  it("is importing when the newest run saved rows, then stopped at the time limit", () => expect(sheetState({ ...base, jobStatus: "partial", jobStartedAt: ago(2), jobSaved: 16 })).toBe("importing"));
  it("a time-limited run that saved nothing is not importing", () => expect(sheetState({ ...base, jobStatus: "partial", jobStartedAt: ago(2), jobSaved: 0 })).toBe("ok"));
  it("is an error when the newest run failed", () => expect(sheetState({ ...base, jobStatus: "failed", jobStartedAt: ago(2) })).toBe("error"));
  it("is an error when the connection is flagged", () => expect(sheetState({ ...base, healthy: false, jobStatus: "success", jobStartedAt: ago(2) })).toBe("error"));
  it("is an error when a run was cut off by the host", () => expect(sheetState({ ...base, jobStatus: "running", jobStartedAt: ago(5) })).toBe("error"));
  it("a run still going is fine", () => expect(sheetState({ ...base, jobStatus: "running", jobStartedAt: ago(1) })).toBe("ok"));
  it("is stalled when live tabs have not synced for an hour", () => expect(sheetState({ ...base, jobStatus: "success", jobStartedAt: ago(90) })).toBe("stalled"));
  it("a tab confirmed a moment ago with no run yet is not stalled", () => expect(sheetState({ ...base, liveSince: ago(1), jobStatus: null, jobStartedAt: null })).toBe("ok"));
  it("a tab live for an hour that never ran is stalled", () => expect(sheetState({ ...base, liveSince: ago(70), jobStatus: null, jobStartedAt: null })).toBe("stalled"));
  it("a sheet with no live tabs is never stalled", () => expect(sheetState({ ...base, liveTabs: 0, jobStatus: null, jobStartedAt: null })).toBe("ok"));
});
