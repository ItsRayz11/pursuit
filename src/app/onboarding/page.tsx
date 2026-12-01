import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PursuitMark } from "@/components/Nav";
import { getCtx, getSession } from "@/lib/session";
import { OnboardingForm } from "./OnboardingForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set up your workspace" };

export default async function Onboarding() {
  const c = await getCtx();
  if (!c) redirect((await getSession()) ? "/" : "/login");
  if (c.onboarded) redirect("/");
  return (
    <div className="authsplit solo">
      <div className="authside">
        <Link href="/" className="wordmark"><span className="logo"><PursuitMark /></span>Pursuit</Link>
        <OnboardingForm defaultName={c.workspaceName} />
      </div>
    </div>
  );
}
