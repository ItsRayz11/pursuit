import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/tokens";
import { parseWebhook, validSignature } from "@/lib/whatsapp/webhook";
import { handleEvents } from "@/lib/whatsapp/inbox";

export const dynamic = "force-dynamic";

/** Meta checks the address once when the webhook is set up: echo its challenge if the verify token matches. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  const given = u.searchParams.get("hub.verify_token") ?? "";
  if (u.searchParams.get("hub.mode") === "subscribe" && token && given && safeEqual(given, token)) {
    return new NextResponse(u.searchParams.get("hub.challenge") ?? "", { headers: { "content-type": "text/plain" } });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

/**
 * Messages, phone-sent copies and delivery updates from Meta. Unsigned bodies are refused. A failure answers 500,
 * so Meta sends the event again; storing by Meta's message id makes that safe.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 1_000_000) return new NextResponse("Too large", { status: 413 });
  if (!validSignature(raw, req.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET)) return new NextResponse("Bad signature", { status: 401 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return new NextResponse("Bad JSON", { status: 400 }); }
  try {
    await handleEvents(parseWebhook(body));
    return new NextResponse("ok");
  } catch (e) {
    console.error("whatsapp webhook", e instanceof Error ? e.message.split(/\r?\nparams:/)[0].slice(0, 200) : "failed"); // never log message text
    return new NextResponse("Error", { status: 500 });
  }
}
