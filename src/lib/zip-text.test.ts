import { describe, expect, it } from "vitest";
import { makeZip } from "@/test/makezip";
import { readChatFile } from "./zip-text";

const file = (name: string, bytes: Uint8Array | string) => {
  const b = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return { name, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer };
};
const CHAT = "11/12/26, 3:45 PM - Ali: salam\n11/12/26, 3:50 PM - Sana: ji";

describe("readChatFile", () => {
  it("reads a stored chat .txt from a zip", async () => {
    expect(await readChatFile(file("WhatsApp Chat - Ali.zip", makeZip([{ name: "WhatsApp Chat - Ali.txt", data: CHAT }]))))
      .toEqual({ fileName: "WhatsApp Chat - Ali.zip", text: CHAT, audio: 0 });
  });
  it("inflates _chat.txt and counts the voice notes", async () => {
    const zip = makeZip([{ name: "00000012-AUDIO.opus", data: "x" }, { name: "_chat.txt", data: CHAT, deflate: true }, { name: "PTT-2.opus", data: "y" }]);
    expect(await readChatFile(file("WhatsApp Chat - Ali.zip", zip))).toEqual({ fileName: "WhatsApp Chat - Ali.zip", text: CHAT, audio: 2 });
  });
  it("refuses a zip without a chat", async () => {
    expect(await readChatFile(file("photos.zip", makeZip([{ name: "a.jpg", data: "x" }])))).toEqual({ fileName: "photos.zip", error: "Not a WhatsApp chat export" });
  });
  it("reads a plain .txt", async () => {
    expect(await readChatFile(file("WhatsApp Chat with Ali.txt", CHAT))).toEqual({ fileName: "WhatsApp Chat with Ali.txt", text: CHAT, audio: 0 });
  });
  it("refuses other files", async () => {
    expect(await readChatFile(file("deck.pdf", "%PDF"))).toEqual({ fileName: "deck.pdf", error: "Not a WhatsApp chat export" });
  });
  it("refuses a broken zip", async () => {
    expect(await readChatFile(file("x.zip", "not a zip at all"))).toEqual({ fileName: "x.zip", error: "Not a WhatsApp chat export" });
  });
  it("stops a chat that unzips too large", async () => {
    const zip = makeZip([{ name: "_chat.txt", data: "a".repeat(6_000_000), deflate: true }]);
    expect(await readChatFile(file("big.zip", zip))).toEqual({ fileName: "big.zip", error: "Chat file too large" });
  });
});
