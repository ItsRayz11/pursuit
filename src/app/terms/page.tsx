import type { Metadata } from "next";
import { PublicFoot, PublicNav } from "@/components/PublicFrame";

export const metadata: Metadata = { title: "Terms" };

export default function Terms() {
  return (
    <div className="land slim">
      <PublicNav />
      <main>
      <article className="doc">
      <h1>Terms of use</h1>
      <p className="sub">Last updated 1 December 2026</p>
      <h2>Using Pursuit</h2>
      <p>You may use Pursuit to find work, find clients and manage your own follow-ups. You are responsible for what you upload and for how you contact people.</p>
      <h2>Contacting people</h2>
      <p>Follow the law where you and the people you contact are. Do not send spam, do not contact people who asked you to stop, and do not upload personal data you have no right to use.</p>
      <h2>Job posts and scores</h2>
      <p>Job posts come from third-party sources and may be outdated or wrong. Scores and AI-written text are suggestions; check them before you rely on them.</p>
      <h2>Fair use</h2>
      <p>The platform AI allowance is shared and limited per day. Automated scraping of Pursuit, attempts to access other workspaces, or abuse of the service lead to suspension.</p>
      <h2>No warranty</h2>
      <p>The service is provided as it is, without guarantees of availability or results. We may change or stop features with notice where practical.</p>
      </article>
      </main>
      <PublicFoot />
    </div>
  );
}
