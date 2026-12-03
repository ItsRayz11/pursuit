import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";
import { loadPlatformConfig } from "@/lib/platform-config";

// Email and Google sign-in can be configured on /admin, so build the handler from the current settings on each request.
async function handle(req: Request) {
  await loadPlatformConfig();
  const h = toNextJsHandler(getAuth());
  return req.method === "GET" ? h.GET(req) : h.POST(req);
}
export const GET = handle;
export const POST = handle;
