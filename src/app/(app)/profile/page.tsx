import type { Metadata } from "next";
import { requireCtx } from "@/lib/session";
import { ProfileEditor } from "@/components/ProfileEditor";
import { loadCareer } from "@/lib/workspace-settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Career profile" };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const welcome = (await searchParams).welcome === "1";
  const career = await loadCareer(c.userId);
  return (
    <>
      <header className="top">
        <div><h1>Career profile</h1><p>{welcome ? "Start here. Pursuit writes only from these facts." : "Used for every CV, cover letter and job match. Only you see it."}</p></div>
      </header>
      <ProfileEditor initial={career} />
    </>
  );
}
