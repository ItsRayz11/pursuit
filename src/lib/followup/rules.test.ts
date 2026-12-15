import { describe, expect, it } from "vitest";
import { formatInTimeZone } from "date-fns-tz";
import { pickAngle, type Angle } from "./angles";
import { parseChat, transcript } from "./chat";
import { checkDraft, tidy } from "./check";
import { factsFor, factState, parseFactLines, type Fact } from "./facts";
import { parseForm } from "./form";
import { draftPrompt, parseDraft, parseReading } from "./prompts";
import { callName, redact } from "./redact";
import { nearlySame } from "./similar";
import { COLD_WHY, fit, planNext, promisedAt, slotOn } from "./timing";

const tz = "Asia/Karachi";
const quiet = { enabled: true, start: "22:00", end: "07:00" };
const local = (d: Date) => formatInTimeZone(d, tz, "yyyy-MM-dd HH:mm");
const now = new Date("2026-12-08T10:00:00Z"); // Tuesday 15:00 in Karachi

describe("pasted chat", () => {
  const o = { leadName: "Imran Example", leadPhone: "0300 1234567", myNames: ["Sana Seller"], tz, now };
  it("reads an Android export, a WhatsApp Web copy and an iPhone export", () => {
    const a = parseChat("07/12/2026, 3:45 pm - Messages are end-to-end encrypted.\n07/12/2026, 3:45 pm - Sana Seller: Salam\n07/12/2026, 9:10 pm - Imran Example: Ji bataen\nkitna kharcha hai", o);
    expect(a.messages.map((m) => m.who)).toEqual(["me", "lead"]);
    expect(a.messages[1].text).toBe("Ji bataen\nkitna kharcha hai");
    expect(local(a.messages[1].at!)).toBe("2026-12-07 21:10");
    expect(a.lastFrom).toBe("lead");
    const b = parseChat("[3:45 PM, 12/7/2026] Sana Seller: Salam\n[3:46 PM, 12/7/2026] +92 300 1234567: Walaikum salam", o);
    expect(b.messages.map((m) => m.who)).toEqual(["me", "lead"]);
    expect(local(b.messages[0].at!)).toBe("2026-12-07 15:45"); // closer to today than 12 July
    const c = parseChat("[2026-12-07, 15:45:10] Sana Seller: Salam", o);
    expect(local(c.messages[0].at!)).toBe("2026-12-07 15:45");
  });
  it("knows the second person once the first is known, and stays unsure otherwise", () => {
    expect(parseChat("07/12/2026, 15:45 - Sana Seller: Salam\n07/12/2026, 15:50 - IE Traders: ok", o).lastFrom).toBe("lead");
    expect(parseChat("07/12/2026, 15:45 - Aaa: Salam\n07/12/2026, 15:50 - Bbb: ok", o).lastFrom).toBeNull();
  });
  it("keeps ordinary notes as they are, and reads Me: / Lead: lines", () => {
    expect(parseChat("Spoke on phone: he wants it next week", o).messages).toEqual([]);
    expect(parseChat("Me: Salam\nLead: baad mein baat karte hain", o).lastFrom).toBe("lead");
    expect(transcript(parseChat("note", o), " just a note ", tz)).toBe("just a note");
  });
  it("counts what we wrote since their last message, one sitting at a time", () => {
    const p = parseChat("01/12/2026, 15:00 - Imran Example: ok\n01/12/2026, 18:00 - Sana Seller: link\n01/12/2026, 18:01 - Sana Seller: yeh dekh lein\n04/12/2026, 18:00 - Sana Seller: Salam", o);
    expect(p.sent.map((s) => s.text)).toEqual(["link\nyeh dekh lein", "Salam"]);
  });
  it("learns when the lead usually answers and whether we say bhai", () => {
    const p = parseChat(["18:00", "19:00", "20:00"].map((t) => `07/12/2026, ${t} - Imran Example: hi`).join("\n") + "\n07/12/2026, 20:05 - Sana Seller: Imran bhai theek hai", o);
    expect(p.replyMin).toBe(19 * 60);
    expect(p.bhai).toBe(true);
  });
});

describe("privacy", () => {
  it("removes every personal detail it knows how to recognise", () => {
    const t = redact("Imran EXAMPLE (imran@mail.example, +92 300-1234567, ۰۳۰۰۱۲۳۴۵۶۷) pays from 0x52908400098527886E0F7030069857D2E4169EE7, PK36SCBL0000001123456702, card 4111 1111 1111 1111, CNIC 42101-1234567-1, https://facebook.com/imran.example, Acme Media. Sana here.",
      { lead: "Imran Example", me: ["Sana Seller"], company: "Acme Media" });
    for (const bad of ["Imran", "EXAMPLE", "@", "1234567", "0x5", "PK36", "4111", "42101", "facebook", "Acme", "Sana"]) expect(t).not.toContain(bad);
  });
  it("does not damage other words, amounts or dates", () => {
    const s = "quality validity 10,000 ka budget, 5% on 2026-12-11 14:30";
    expect(redact(s, { lead: "Ali" })).toBe(s);
    expect(redact("Ali ne kaha", { lead: "Ali" })).toBe("[NAME] ne kaha");
  });
  it("never leaves half a number when a long text is cut", () => {
    const p = parseChat("x", { leadName: "A", leadPhone: null, myNames: [], tz, now });
    const t = `${"a".repeat(50)} 0300 1234567 theek hai\nnext line ok`;
    expect(redact(transcript(p, t, tz, 32))).not.toMatch(/\d/);
    expect(redact(transcript(p, t.replace("\n", " "), tz, 34))).not.toMatch(/\d/);
  });
  it("picks the name people are called by", () => {
    expect([callName("Muhammad Bilal Khan"), callName("SYED HASSAN"), callName("Muhammad"), callName("dr. ayesha")]).toEqual(["Bilal", "Hassan", "Muhammad", "Ayesha"]);
  });
});

describe("timing", () => {
  const base = { now, tz, quiet, lastFrom: "me" as const, replyMin: 18 * 60 };
  it("spaces silence at about days 2, 5, 10, 21, then monthly, then asks whether to stop", () => {
    let day = 0;
    const days = [1, 2, 3, 4, 5].map((n) => (day += Math.round((planNext({ ...base, unanswered: n }).at.getTime() - now.getTime()) / 86400e3)));
    expect(days).toEqual([2, 5, 10, 21, 51]);
    expect(planNext({ ...base, unanswered: 7 }).why).toBe("Monthly check-in");
    expect(planNext({ ...base, unanswered: 8 }).why).toMatch(/Decide whether to stop/);
  });
  it("counts from the last message when an old chat is added", () => {
    const old = new Date(now.getTime() - 10 * 86400e3);
    expect(planNext({ ...base, unanswered: 1, since: old }).at.getTime() - now.getTime()).toBe(30 * 60000);
    expect(local(planNext({ ...base, unanswered: 4, since: old }).at)).toBe("2026-12-09 18:00");
  });
  it("puts what the lead said before the fixed spacing", () => {
    expect(local(planNext({ ...base, unanswered: 1, promised: "2026-12-15" }).at)).toBe("2026-12-15 18:00");
    expect(local(planNext({ ...base, unanswered: 1, promised: "2026-12-15T11:30" }).at)).toBe("2026-12-15 11:30");
    expect(planNext({ ...base, unanswered: 1, wait: { days: 6, reason: "Travelling" } })).toMatchObject({ why: "Travelling" });
    expect(planNext({ ...base, unanswered: 1, promised: "2026-12-01" }).why).toMatch(/No answer/); // already passed
    expect(promisedAt({ promised: "2026-99-99", now, tz, quiet })).toBeNull();
  });
  it("stays out of the night and Friday prayers, and starts in the afternoon", () => {
    expect(local(fit(new Date("2026-12-08T18:30:00Z"), tz, quiet))).toBe("2026-12-09 07:00");
    expect(local(fit(new Date("2026-12-11T08:00:00Z"), tz, quiet))).toBe("2026-12-11 14:30");
    for (const seed of ["a", "lead-2", "zzzz"]) {
      const h = Number(local(planNext({ ...base, replyMin: null, seed, unanswered: 1 }).at).slice(11, 13));
      expect(h).toBeGreaterThanOrEqual(14); expect(h).toBeLessThan(22);
    }
  });
  it("stops after two messages to someone who never answered", () => {
    expect(planNext({ ...base, cold: true, unanswered: 1 }).why).toBe("No answer to the last message yet");
    expect(planNext({ ...base, cold: true, unanswered: 2 }).why).toBe(COLD_WHY);
    expect(planNext({ ...base, unanswered: 2 }).why).toBe("No answer to the last 2 messages");
  });
  it("finds the next writing hour, and none once today's has passed", () => {
    expect(local(slotOn(0, { ...base })!)).toBe("2026-12-08 18:00");
    expect(slotOn(0, { ...base, now: new Date("2026-12-08T12:45:00Z") })).toBeNull();
    expect(local(slotOn(1, { ...base })!)).toBe("2026-12-09 18:00");
  });
  it("answers someone who wrote last soon", () => {
    expect(planNext({ ...base, lastFrom: "lead", unanswered: 0 }).at.getTime() - now.getTime()).toBe(30 * 60000);
  });
});

describe("the same text to two people", () => {
  const a = { text: "Imran, aap apne ads ka payment kis card se karte hain?", name: "Imran Example" };
  it.each([
    ["Bilal, aap apne ads ka payment kis card se karte hain?", true], ["Bilal aap apne ads ka payment abhi kis card se karte hain", true],
    ["Bilal, setup mein kis step par ruk gaye hain?", false], ["Salam Bilal", false],
  ])("%s", (text, same) => expect(nearlySame(a, { text, name: "Bilal Sample" })).toBe(same));
  it("does not compare greetings", () => expect(nearlySame({ text: "Salam", name: "A" }, { text: "Salam", name: "B" })).toBe(false));
});

describe("angles", () => {
  const base = { stage: "interested", yourTurn: false, promisedNow: false, account: null, unanswered: 1, used: [] as Angle[], skip: [] as Angle[] };
  it("never repeats the last one and goes through the others first", () => {
    const used: Angle[] = [];
    for (let i = 0; i < 6; i++) { const a = pickAngle({ ...base, used }); expect(a).not.toBe(used.at(-1)); used.push(a); }
    expect(new Set(used.slice(0, 3)).size).toBe(3);
  });
  it("gives another one when asked, even after all were turned down", () => {
    const skip: Angle[] = [];
    for (let i = 0; i < 5; i++) { const a = pickAngle({ ...base, skip }); expect(a).not.toBe(skip.at(-1)); skip.push(a); }
  });
  it("answers first when it is our turn, and offers a way out after three unanswered", () => {
    expect(pickAngle({ ...base, yourTurn: true, used: ["reply"] })).toBe("reply");
    expect(pickAngle({ ...base, unanswered: 3, used: ["setup_help", "side_by_side", "own_spend"] })).toBe("easy_out");
  });
  it("reminds only normal accounts about the limit", () => {
    expect(pickAngle({ ...base, stage: "first_payment", account: "normal" })).toBe("limit_reminder");
    expect(pickAngle({ ...base, stage: "first_payment", account: "ad_spender" })).toBe("check_in");
  });
});

describe("offer facts", () => {
  const f = (o: Partial<Fact>): Fact => ({ id: "1", account: "everyone", text: "x", source: "s", endsOn: null, confirmedAt: now, ...o });
  it("only live facts for this kind of account count", () => {
    expect(factState(f({ endsOn: "2026-12-31" }), "2026-12-31")).toBe("live");
    expect(factState(f({ endsOn: "2026-12-31" }), "2027-01-01")).toBe("expired");
    expect(factState(f({ confirmedAt: null }), "2026-12-01")).toBe("unconfirmed");
    const all = [f({ id: "a" }), f({ id: "b", account: "normal" }), f({ id: "c", account: "ad_spender" }), f({ id: "d", confirmedAt: null })];
    expect(factsFor(all, "normal", "2026-12-01").map((x) => x.id)).toEqual(["a", "b"]);
    expect(factsFor(all, null, "2026-12-01").map((x) => x.id)).toEqual(["a"]);
  });
  it("reads several lines at once and says what is wrong with a line", () => {
    const r = parseFactLines("# comment\nAd spender account | 7% on ads | Deck | 2026-12-31\nnormal | Card fee |  |\neveryone | App is free | Site | none\nvip | x\nnormal | y | z | 31/12/2026");
    expect(r.facts.map((x) => [x.account, x.endsOn, x.confirmed])).toEqual([["ad_spender", "2026-12-31", true], ["normal", null, false], ["everyone", null, true]]);
    expect(r.errors).toHaveLength(2);
  });
});

describe("draft check", () => {
  const i = { facts: ["7% cashback on the first $15,000 each month (valid until 2026-11-30)"], said: "LEAD: mera $4000 ka budget hai, 9% mil raha hai", name: "Imran", bhai: false };
  it("lets a good message through", () => {
    expect(checkDraft("Imran, aap ke $4,000 ke ads ka payment is card se try karen?", i)).toEqual([]);
    expect(checkDraft("Pehle $15k par 7% cashback 30 November tak hai.", i)).toEqual([]);
    expect(checkDraft("7% cashback 29 November tak hai, fee $12.", i)).toHaveLength(2);
    expect(checkDraft("Setup mein 5 minute lagte hain, kal 5:30 baje call kar lein?", i)).toEqual([]);
    expect(checkDraft("Aik test karte hain, $100 is card par aur $100 apne card par.", { ...i, extra: [100, 30000] })).toEqual([]);
  });
  it.each([
    ["Aap ko 9% cashback milega.", /9%/], ["Cashback $4000 tak hai.", /4000/], ["Aap ko bonus bhi milega.", /bonus/], ["Saat feesad cashback hai.", /in words/],
    ["Imran, theek hai Imran.", /name more than once/], ["Imran bhai, kya socha", /bhai/], ["Sirf aaj ka offer hai.", /urgency/], ["Aap USDT hum se khareed lein.", /USDT/],
    ["Theek hai? Kab karen?", /one question/], ["a\nb\nc", /two lines/], ["Salam [COMPANY]", /placeholder/], ["", /empty/], ["Yeh dekhen: pay-card.example.com", /link/],
  ])("refuses: %s", (t, why) => expect(checkDraft(t, i).join(" ")).toMatch(why));
  it("allows no offer words once no fact is live", () => {
    expect(checkDraft("Is card par cashback milta hai.", { ...i, facts: [] })).toHaveLength(1);
  });
  it("tidies quotes and dashes", () => expect(tidy("“Salam — kya haal hai”")).toBe("Salam, kya haal hai"));
});

describe("form message", () => {
  it("reads the fields in any order", () => {
    expect(parseForm("Email: imran@mail.example\nPhone number: +923001234567\nWhat is your monthly ad spend?: $1,000 - $5,000\nFull name: Imran Example")).toMatchObject({
      name: "Imran Example", email: "imran@mail.example", phone: "+923001234567", notes: "What is your monthly ad spend?: $1,000 - $5,000",
    });
  });
  it("reads answers on the next line and loose text", () => {
    expect(parseForm("*Full name:*\nImran Example\n*WhatsApp number:*\n0300 1234567")).toMatchObject({ name: "Imran Example", phone: "0300 1234567", notes: "" });
    expect(parseForm("Hi I want the card, my number is 0300-1234567 and imran@mail.example")).toMatchObject({ name: "", phone: "0300-1234567", email: "imran@mail.example" });
    expect(parseForm("")).toMatchObject({ name: "", phone: "", email: "" });
  });
});

describe("AI answers", () => {
  it("keeps only what fits", () => {
    expect(parseReading('```json\n{"summary":"Wants it","stage":"vip","now":"busy","promised":"soon","wait_days":400,"current_card":"unknown","account":"normal"}\n```'))
      .toMatchObject({ summary: "Wants it", stage: null, now: "busy", promised: null, wait: null, currentCard: null, account: "normal" });
    expect(parseReading("sorry")).toBeNull();
    expect(parseDraft('{"message":"Salam","voice":null,"needs_answer":"none"}')).toEqual({ message: "Salam", voice: "", needsAnswer: null });
    expect(parseDraft('{"voice":"x"}')).toBeNull();
  });
  it("tells the AI when there are no confirmed terms", () => {
    const q = draftPrompt({ angle: "own_spend", today: "2026-12-11", stage: "Talking", now: "Waiting", sells: "", profile: {}, facts: [], conversation: "", notes: "", sent: [], samples: [] });
    expect(q.prompt).toContain("no confirmed offer terms");
    expect(q.system).toContain('Do not write "bhai"');
  });
});

describe("examples in the draft prompt", () => {
  const base = { angle: "own_spend" as const, today: "2026-12-11", stage: "Talking", now: "Waiting", sells: "", profile: {}, facts: [], conversation: "", notes: "", sent: [], samples: [] };
  it("shows how our side answered before, only when there are examples", () => {
    expect(draftPrompt({ ...base, examples: [{ lead: "fee kitni hai", us: "5 dollar" }] }).prompt).toContain("<examples>\n- LEAD: fee kitni hai / US: 5 dollar\n</examples>");
    expect(draftPrompt({ ...base, examples: [] }).prompt).not.toContain("<examples>");
  });
});
