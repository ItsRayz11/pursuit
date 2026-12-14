import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { isStop, parseWebhook, validSignature } from "./webhook";

const sign = (raw: string, secret: string) => `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
const wrap = (field: string, value: object) => ({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field, value }] }] });
const meta = { display_phone_number: "923000000000", phone_number_id: "555" };

describe("validSignature", () => {
  it("accepts Meta's signature and refuses anything else", () => {
    const raw = JSON.stringify({ a: 1 });
    expect(validSignature(raw, sign(raw, "s3cret"), "s3cret")).toBe(true);
    expect(validSignature(raw, sign(raw, "other"), "s3cret")).toBe(false);
    expect(validSignature(`${raw} `, sign(raw, "s3cret"), "s3cret")).toBe(false);
    expect(validSignature(raw, null, "s3cret")).toBe(false);
    expect(validSignature(raw, "sha256=zz", "s3cret")).toBe(false);
    expect(validSignature(raw, sign(raw, "s3cret"), undefined)).toBe(false);
  });
});

describe("parseWebhook", () => {
  it("reads incoming messages and delivery updates", () => {
    const ev = parseWebhook(wrap("messages", {
      metadata: meta,
      messages: [
        { from: "923001234567", id: "wamid.A", timestamp: "1739321024", type: "text", text: { body: "Salam, card kaise milega?" } },
        { from: "923001234567", id: "wamid.B", timestamp: "1739321030", type: "image", image: { caption: "screenshot" } },
        { from: "923001234567", id: "wamid.C", timestamp: "1739321031", type: "reaction", reaction: { emoji: "👍" } },
      ],
      statuses: [{ id: "wamid.X", status: "failed", errors: [{ code: 131026, title: "Message undeliverable" }] }],
    }));
    expect(ev).toEqual([
      { kind: "in", phoneNumberId: "555", peer: "923001234567", waId: "wamid.A", at: new Date(1739321024000), type: "text", text: "Salam, card kaise milega?" },
      { kind: "in", phoneNumberId: "555", peer: "923001234567", waId: "wamid.B", at: new Date(1739321030000), type: "image", text: "screenshot" },
      { kind: "status", phoneNumberId: "555", waId: "wamid.X", status: "failed", error: "Message undeliverable" },
    ]);
  });

  it("reads messages sent from the phone app", () => {
    const ev = parseWebhook(wrap("smb_message_echoes", {
      metadata: meta, message_echoes: [{ from: "923000000000", to: "+92 300 1234567", id: "wamid.E", timestamp: "1739321024", type: "text", text: { body: "Ji, link bhej raha hoon" } }],
    }));
    expect(ev).toEqual([{ kind: "out", phoneNumberId: "555", peer: "923001234567", waId: "wamid.E", at: new Date(1739321024000), type: "text", text: "Ji, link bhej raha hoon" }]);
  });

  it("reads the imported chat history, both directions, as history", () => {
    const ev = parseWebhook(wrap("history", { metadata: meta, history: [{ metadata: { phase: 0, chunk_order: 1, progress: 100 }, threads: [{ id: "923001234567", messages: [
      { from: "923001234567", id: "h1", timestamp: "1700000000", type: "text", text: { body: "Card chahiye" }, history_context: { status: "read" } },
      { from: "923000000000", id: "h2", timestamp: "1700000100", type: "text", text: { body: "Ji zaroor" }, history_context: { status: "read" } },
      { from: "923001234567", id: "h3", timestamp: "1700000200", type: "media_placeholder" },
    ] }] }] }));
    expect(ev.map((e) => e.kind === "in" || e.kind === "out" ? [e.kind, e.peer, e.text, e.history] : [])).toEqual([
      ["in", "923001234567", "Card chahiye", true], ["out", "923001234567", "Ji zaroor", true],
    ]);
  });

  it("notices a disconnected account and ignores everything else", () => {
    expect(parseWebhook(wrap("account_update", { event: "PARTNER_REMOVED", waba_info: { waba_id: "980" } }))).toEqual([{ kind: "removed", wabaId: "980" }]);
    expect(parseWebhook(wrap("account_update", { event: "PARTNER_ADDED", waba_info: { waba_id: "980" } }))).toEqual([]);
    expect(parseWebhook({ object: "page", entry: [] })).toEqual([]);
    expect(parseWebhook(null)).toEqual([]);
    expect(parseWebhook(wrap("messages", { messages: [{ from: "1", id: "x", type: "text" }] }))).toEqual([]); // no number id
  });
});

describe("isStop", () => {
  it("only a short request to stop counts", () => {
    for (const t of ["STOP", "stop.", " Band karo ", "mat bhejo!"]) expect(isStop(t)).toBe(true);
    for (const t of ["don't stop", "stop by the office tomorrow please", "band karo nahi", null, ""]) expect(isStop(t)).toBe(false);
  });
});
