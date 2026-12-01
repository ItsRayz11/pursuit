import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { sha256 } from "@/lib/tokens";
import { googleEnabled } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { SignUpForm } from "@/components/auth/AuthForms";
import { SignOutButton } from "@/components/Nav";
import { AcceptButton } from "./AcceptButton";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Accept invitation" };

export default async function Accept({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const [row] = token
    ? await db.select({ inv: schema.invite, ws: schema.workspace.name }).from(schema.invite)
      .innerJoin(schema.workspace, eq(schema.workspace.id, schema.invite.workspaceId))
      .where(and(eq(schema.invite.tokenHash, sha256(token)), isNull(schema.invite.acceptedAt), isNull(schema.invite.revokedAt), gt(schema.invite.expiresAt, new Date()))).limit(1)
    : [];
  if (!row) {
    return (
      <div className="authform">
        <h1>Invitation not valid</h1>
        <p>This link has expired, was already used, or was revoked. Ask the workspace admin for a new one.</p>
        <Link className="btn" href="/login">Go to sign in</Link>
      </div>
    );
  }
  const { inv, ws } = row;
  const s = await getSession();
  if (s) {
    if (s.user.email.toLowerCase() !== inv.email.toLowerCase()) {
      return (
        <div className="authform">
          <h1>Wrong account</h1>
          <p>This invitation is for <b>{inv.email}</b>, but you are signed in as <b>{s.user.email}</b>. Sign out, then open the link again.</p>
          <SignOutButton />
        </div>
      );
    }
    return (
      <div className="authform">
        <h1>Join {ws}</h1>
        <p>You were invited as <b>{inv.role}</b>. Your own workspace stays as it is; you can switch between them from the menu.</p>
        <AcceptButton token={token} />
      </div>
    );
  }
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.user).where(sql`lower(${schema.user.email}) = ${inv.email.toLowerCase()}`);
  if (n > 0) {
    return (
      <div className="authform">
        <h1>Join {ws}</h1>
        <p>You already have a Pursuit account for <b>{inv.email}</b>. Sign in, then open this link again to accept.</p>
        <Link className="btn" href={`/login?next=${encodeURIComponent(`/accept?token=${token}`)}`}>Sign in to accept</Link>
      </div>
    );
  }
  return <Suspense><SignUpForm google={googleEnabled()} invite={{ token, email: inv.email, name: inv.displayName, workspace: ws }} /></Suspense>;
}
