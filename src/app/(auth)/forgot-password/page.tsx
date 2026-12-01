import type { Metadata } from "next";
import { ForgotForm } from "@/components/auth/AuthForms";
import { emailEnabled } from "@/lib/email";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPage() {
  return <ForgotForm emailOn={emailEnabled()} />;
}
