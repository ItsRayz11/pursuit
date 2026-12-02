import { describe, expect, it } from "vitest";
import { friendlyAiError } from "./index";

describe("friendlyAiError", () => {
  it("never shows raw provider JSON or request ids", () => {
    const raw = '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},"request_id":"req_011Chc"}';
    const out = friendlyAiError(raw);
    expect(out).toMatch(/rejected the key/);
    expect(out).not.toMatch(/req_|\{/);
  });
  it("maps quota, timeout, outage and unknown errors", () => {
    expect(friendlyAiError("429 rate_limit_error")).toMatch(/quota|rate/);
    expect(friendlyAiError("The operation was aborted due to timeout")).toMatch(/in time/);
    expect(friendlyAiError("503 overloaded")).toMatch(/trouble/);
    expect(friendlyAiError("weird")).toMatch(/failed/);
  });
});
