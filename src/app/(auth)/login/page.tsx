import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/auth/AuthForms";
import { googleEnabled } from "@/lib/auth";
import { getSession } from "@/lib/session";

export const metadata: Metadata = { title: "Sign in" };

/** Same rule as the sign-in form: only a same-site path, no backslashes or control characters. */
function safeNext(v: unknown): string {
  if (typeof v !== "string" || !v.startsWith("/") || v.startsWith("//") || /[\\\u0000-\u001f]/.test(v)) return "/";
  return v;
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Already signed in (for example from another tab): go where the link meant to go, such as an invitation.
  if (await getSession()) redirect(safeNext((await searchParams).next));
  return <Suspense><SignInForm google={googleEnabled()} /></Suspense>;
}
