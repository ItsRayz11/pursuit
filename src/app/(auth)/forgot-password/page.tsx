import type { Metadata } from "next";
import { ForgotForm } from "@/components/auth/AuthForms";
import { emailEnabled } from "@/lib/email";
import { loadPlatformConfig } from "@/lib/platform-config";

export const metadata: Metadata = { title: "Reset password" };

export const dynamic = "force-dynamic";

export default async function ForgotPage() {
  await loadPlatformConfig();
  return <ForgotForm emailOn={emailEnabled()} />;
}
