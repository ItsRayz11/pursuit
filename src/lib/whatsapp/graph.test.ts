import { afterEach, describe, expect, it, vi } from "vitest";
import { listTemplates } from "./graph";

describe("listTemplates", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("keeps only approved templates Pursuit can fill", async () => {
    const t = (name: string, components: object[], extra: object = {}) => ({ name, language: "en", status: "APPROVED", category: "UTILITY", components, ...extra });
    const data = [
      t("plain", [{ type: "BODY", text: "Salam {{1}}, {{ 2 }} and {{1}} again" }, { type: "FOOTER", text: "f" }]),
      t("named", [{ type: "BODY", text: "Hi {{first_name}}" }], { parameter_format: "NAMED" }),
      t("img_header", [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Hi" }]),
      t("var_header", [{ type: "HEADER", format: "TEXT", text: "Order {{1}}" }, { type: "BODY", text: "Hi" }]),
      t("url_button", [{ type: "BODY", text: "Hi" }, { type: "BUTTONS", buttons: [{ type: "URL", url: "https://x.test/{{1}}" }] }]),
      t("gap", [{ type: "BODY", text: "Hi {{2}}" }]),
      { ...t("rejected", [{ type: "BODY", text: "Hi" }]), status: "REJECTED" },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data }), { status: 200 })));
    const r = await listTemplates("1234567", "tok");
    expect(r.ok && r.templates.map((x) => [x.name, x.params])).toEqual([["plain", 2]]);
  });
});
