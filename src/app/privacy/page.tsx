import type { Metadata } from "next";
import { PublicFoot, PublicNav } from "@/components/PublicFrame";

export const metadata: Metadata = { title: "Privacy" };

export default function Privacy() {
  return (
    <div className="land slim">
      <PublicNav />
      <main>
      <article className="doc">
      <h1>Privacy</h1>
      <p className="sub">Last updated 15 December 2026</p>
      <h2>What we store</h2>
      <p>Your account (name, email, a hashed password or your Google sign-in), the workspaces you belong to, and what you put in them: leads, applications, notes, follow-up history, your career profile and documents you generate.</p>
      <h2>Public job posts</h2>
      <p>The shared feed is built from publicly listed job posts on job boards, company career pages and public channels. We store the post text, company, link and dates so everyone can search them. If you own a listing and want it removed, contact us.</p>
      <h2>API keys</h2>
      <p>Keys you add for AI or data providers are encrypted with AES-256-GCM before they are stored and are only decrypted on the server to make the request you asked for. They are never sent to your browser after you save them.</p>
      <h2>AI features</h2>
      <p>When you use a writing or scoring tool, the relevant profile, job or lead text is sent to the AI provider that runs it (your own key, or the platform key). Providers process it under their own terms. Nothing is sent unless you press the button.</p>
      <h2>WhatsApp messages</h2>
      <p>A workspace admin can connect a WhatsApp number through Meta&apos;s WhatsApp Business Platform. Meta then sends Pursuit the messages that number exchanges. We keep only messages with people who are already leads in that workspace, and use them to show the conversation on the lead and plan the next follow-up. Messages with anyone else are dropped without being stored. We never sell this data or use it for advertising. Stored messages stay until the workspace deletes the lead or the workspace. Disconnecting the number in Settings stops new messages being collected.</p>
      <p>Team members can also upload chats they exported from WhatsApp themselves. We store the text of chats that match a lead in that workspace; files that match no lead are not saved. Voice notes are turned into text on the team member&apos;s own computer before upload, and the audio is never sent to Pursuit. Stored chats are shown on the lead, used to plan follow-ups, and deleted with the lead or the workspace. When a message is drafted, short excerpts of how the team answered similar questions from other leads may be included, with names, phone numbers and other personal details removed first.</p>
      <h2>Who can see your data</h2>
      <p>Members of a workspace see that workspace&apos;s records according to their role. The platform operator can see account-level information (email, sign-up date, usage counts) to run and protect the service.</p>
      <h2>Deleting your data</h2>
      <p>Workspace admins can delete records at any time. To delete your account and personal workspace, contact the operator from the email on your account.</p>
      </article>
      </main>
      <PublicFoot />
    </div>
  );
}
