import { describe, expect, it } from "vitest";
import { MAX_URL, pickTarget, waLink } from "./link";

describe("waLink", () => {
  it("opens the phone app with wa.me", () => {
    expect(waLink("923001234567", "Salam", "app")).toEqual({ href: "https://wa.me/923001234567?text=Salam", withText: true });
  });
  it("opens WhatsApp Web straight on the chat, skipping the wa.me landing page", () => {
    expect(waLink("923001234567", "Hi there", "web").href).toBe("https://web.whatsapp.com/send?phone=923001234567&text=Hi%20there");
  });
  it("opens WhatsApp Desktop only when asked for", () => {
    expect(waLink("923001234567", "Hi", "desktop").href).toBe("whatsapp://send?phone=923001234567&text=Hi");
  });
  it("leaves the text out when there is none", () => {
    expect(waLink("923001234567", "", "app").href).toBe("https://wa.me/923001234567");
    expect(waLink("923001234567", undefined, "web").href).toBe("https://web.whatsapp.com/send?phone=923001234567");
    expect(waLink("923001234567", "   ", "desktop").href).toBe("whatsapp://send?phone=923001234567");
  });
  it("encodes Urdu, emoji, new lines and ampersands", () => {
    const text = "سلام بھائی 👋\nRates & fees?";
    const { href } = waLink("923001234567", text, "web");
    expect(href).not.toMatch(/\n| /);
    expect(new URL(href).searchParams.get("text")).toBe(text);
    expect(href.split("&").length).toBe(2); // the & in the message is encoded, so only phone & text split
  });
  it("drops the text, and says so, when the address would be too long", () => {
    const long = "ا".repeat(500); // each letter becomes 6 characters once encoded
    const r = waLink("923001234567", long, "app");
    expect(r).toEqual({ href: "https://wa.me/923001234567", withText: false });
    expect(waLink("923001234567", "a".repeat(MAX_URL - 40), "app").withText).toBe(true);
  });
  it("picks the app on touch screens and the saved choice on a computer", () => {
    expect(pickTarget(true, "desktop")).toBe("app");
    expect(pickTarget(false, null)).toBe("web");
    expect(pickTarget(false, "desktop")).toBe("desktop");
    expect(pickTarget(false, "junk")).toBe("web");
  });
  it("keeps only the digits of the number", () => {
    expect(waLink("+92 300-1234567", "x", "app").href).toBe("https://wa.me/923001234567?text=x");
  });
});

describe("WhatsApp Business on Android", () => {
  it("names the Business app in an intent link", () => {
    expect(waLink("+92 300 1234567", "Salam", "business").href).toBe("intent://send/?phone=923001234567&text=Salam#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end");
  });
  it("is only picked on a phone that chose it: the intent on Android, whatsapp:// on iPhone", () => {
    expect(pickTarget(true, null, "business", true)).toBe("business");
    expect(pickTarget(true, null, "business", false)).toBe("business_ios");
    expect(pickTarget(true, null, "app", false)).toBe("app");
    expect(pickTarget(false, null, "business", true)).toBe("web");
  });
  it("uses the whatsapp:// address on iPhone, not wa.me", () => {
    expect(waLink("+92 300 1234567", "Salam", "business_ios").href).toBe("whatsapp://send?phone=923001234567&text=Salam");
  });
});
