import type { Ctx } from "@/lib/session";

/** Fills the Pursuit-specific context fields for integration tests that build a Ctx by hand (Clients mode by default). */
export function testCtx(c: Pick<Ctx, "userId" | "memberId" | "name" | "role" | "workspaceId" | "tz"> & Partial<Ctx>): Ctx {
  return {
    email: "int@test.local", workspaceName: "Test", mode: "clients", kind: "client", platformRole: "user", onboarded: true,
    ...c,
  };
}
