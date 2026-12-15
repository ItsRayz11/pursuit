import { describe, expect, it } from "vitest";
import { contactFromFileName, isExport, matchLead, newestPart, type LeadLite } from "./chatimport";
import { parseChat } from "./chat";

const leads: LeadLite[] = [
  { id: "a", name: "Imran Example", phoneNorm: "923001234567" },
  { id: "b", name: "Muhammad Bilal Khan", phoneNorm: "923331112222" },
  { id: "c", name: "Ali Raza", phoneNorm: "923214445555" },
  { id: "d", name: "Ali Hassan", phoneNorm: null },
  { id: "e", name: "Muhammad Ali", phoneNorm: "923459998888" },
];
const team = ["Sana Seller"];
const chat = (lead: string) => `11/12/26, 3:45 PM - ${lead}: salam card chahiye\n11/12/26, 3:50 PM - Sana Seller: ji zaroor`;

describe("contactFromFileName", () => {
  it("reads an Android phone file name", () => expect(contactFromFileName("WhatsApp Chat with +92 300 1234567.txt")).toEqual({ phone: "923001234567", name: null }));
  it("reads an iOS name zip", () => expect(contactFromFileName("WhatsApp Chat - Ali Khan.zip")).toEqual({ phone: null, name: "Ali Khan" }));
  it("knows nothing from _chat.txt", () => expect(contactFromFileName("_chat.txt")).toEqual({ phone: null, name: null }));
  it("drops the transcriber suffix", () => expect(contactFromFileName("WhatsApp Chat with Sana.with-voice.txt")).toEqual({ phone: null, name: "Sana" }));
});

describe("matchLead", () => {
  it("matches the phone in the file name", () => {
    const m = matchLead({ fileName: "WhatsApp Chat with 0300-1234567.txt", text: chat("0300-1234567") }, leads, team);
    expect(m).toMatchObject({ leadId: "a", how: "phone", group: false });
  });
  it("matches a sender that is a phone", () => {
    const m = matchLead({ fileName: "_chat.txt", text: chat("+92 300 1234567") }, leads, team);
    expect(m).toMatchObject({ leadId: "a", how: "phone" });
  });
  it("matches a unique name through the called name", () => {
    const m = matchLead({ fileName: "WhatsApp Chat with Bilal Khan.txt", text: chat("Bilal Khan") }, leads, team);
    expect(m).toMatchObject({ leadId: "b", how: "name" });
  });
  it("does not guess between two leads called Ali", () => {
    const m = matchLead({ fileName: "WhatsApp Chat with Ali.txt", text: chat("Ali") }, leads, team);
    expect(m.leadId).toBeNull();
    expect(m.candidates.map((x) => x.id)).toEqual(expect.arrayContaining(["c", "d"]));
  });
  it("offers a candidate for a contact saved under another name", () => {
    const m = matchLead({ fileName: "WhatsApp Chat with Ali Bhai Ads.txt", text: chat("Ali Bhai Ads") }, leads, team);
    expect(m.leadId).toBeNull();
    expect(m.candidates.map((x) => x.id)).toContain("e");
    expect(m.candidates.length).toBeLessThanOrEqual(5);
  });
  it("marks a group chat", () => {
    const text = `${chat("Ali Raza")}\n11/12/26, 4:00 PM - Bilal: hi\n11/12/26, 4:01 PM - Kamran: hello`;
    expect(matchLead({ fileName: "WhatsApp Chat with Ads Group.txt", text }, leads, team).group).toBe(true);
  });
});

describe("isExport", () => {
  it("rejects plain text", () => expect(isExport("hello\nworld")).toBe(false));
  it("accepts an Android export", () => expect(isExport(chat("Ali"))).toBe(true));
  it("accepts an iOS export", () => expect(isExport("[11/12/2026, 15:45:10] Ali: hi\n[11/12/2026, 15:46:10] Sana Seller: ji")).toBe(true));
});

describe("newestPart", () => {
  it("keeps the newest whole lines", () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `11/12/26, 3:45 PM - Ali: line ${i} ${"x".repeat(40)}`);
    const r = newestPart(lines.join("\n"), 40_000);
    expect(r.cut).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(40_000);
    expect(r.text.endsWith(lines[999])).toBe(true);
    expect(r.text.startsWith("11/12/26")).toBe(true);
  });
  it("leaves a short chat alone", () => expect(newestPart("a\nb", 40_000)).toEqual({ text: "a\nb", cut: false }));
});

describe("voice notes in exports", () => {
  const o = { leadName: "Ali", leadPhone: null, myNames: team, tz: "Asia/Karachi", now: new Date("2026-12-15T10:00:00Z") };
  it("treats an iOS attachment as a voice note or file", () => {
    const p = parseChat("[11/12/2026, 15:45:10] Ali: <attached: 00000012-AUDIO-2026-12-11-15-45-10.opus>", o);
    expect(p.messages[0].text).toBe("(voice note or file)");
  });
  it("keeps a transcribed voice note", () => {
    const p = parseChat("11/12/26, 3:45 PM - Ali: (voice note) haan card chahiye", o);
    expect(p.messages[0].text).toBe("(voice note) haan card chahiye");
  });
});

describe("WhatsApp notices", () => {
  const o = { leadName: "Ali Khan", leadPhone: null, myNames: team, tz: "Asia/Karachi", now: new Date("2026-12-15T10:00:00Z") };
  it("drops the iPhone encryption notice credited to the contact", () => {
    const p = parseChat("[11/12/2026, 15:45:10] Ali Khan: \u200eMessages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.\n[11/12/2026, 15:46:10] Sana Seller: salam", o);
    expect(p.messages.map((m) => m.who)).toEqual(["me"]);
  });
  it("drops other notices too", () => {
    const p = parseChat("[11/12/2026, 15:45:10] Ali Khan: \u200eAli Khan is a contact\n[11/12/2026, 15:45:11] Ali Khan: \u200eMissed voice call\n[11/12/2026, 15:45:12] Ali Khan: \u200eThis business uses a secure service from Meta to manage this chat. Tap to learn more.", o);
    expect(p.messages).toEqual([]);
  });
  it("drops number and security code notices in WhatsApp's own words", () => {
    const p = parseChat([
      "[11/12/2026, 15:45:10] Ali Khan: ‎Your security code with Ali Khan changed. Tap to learn more.",
      "[11/12/2026, 15:45:11] Ali Khan: ‎Ali Khan changed their phone number to a new number. Tap to message or add the new number.",
      "[11/12/2026, 15:45:12] Ali Khan: ‎Ali Khan changed to +92 300 1234567",
      "[11/12/2026, 15:45:13] Ali Khan: ‎Disappearing messages were turned off.",
    ].join("\n"), o);
    expect(p.messages).toEqual([]);
  });
  it("keeps a lead's own words that only sound like a notice", () => {
    const said = ["my card security code changed, what now?", "I changed to a new number", "disappearing messages kaise band karun", "this business is legit?", "missed voice call aapki, call karo"];
    const p = parseChat(said.map((t, i) => `[11/12/2026, 15:4${i}:10] Ali Khan: ${t}`).join("\n"), o);
    expect(p.messages.map((m) => m.text)).toEqual(said);
  });
  it("a notice does not make the contact a second person in the chat", () => {
    // Without the notice there are two people, so the unknown one is the lead.
    const p = parseChat("[11/12/2026, 15:45:10] Ali Khan: ‎Ali Khan is a contact\n[11/12/2026, 15:46:10] Sana Seller: salam\n[11/12/2026, 15:47:10] Ads Wale: ji fee?", o);
    expect(p.messages.map((m) => m.who)).toEqual(["me", "lead"]);
  });
});
