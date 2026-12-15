import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import "./globals.css";
import "./public.css";
import "./app.css";
import "./motion.css";
import { PwaRegister } from "@/components/InstallApp";

const display = Bricolage_Grotesque({ variable: "--font-display", subsets: ["latin"] });
const body = Figtree({ variable: "--font-body", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Pursuit", template: "%s | Pursuit" },
  description: "Find work, find clients, never miss a follow-up. One feed of hiring posts, an application tracker and a lead CRM with a follow-up engine.",
  applicationName: "Pursuit",
  metadataBase: new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000"),
  openGraph: { title: "Pursuit", description: "Every hiring post is two opportunities: your next application, or your next lead.", type: "website" },
  icons: { apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Pursuit", statusBarStyle: "default" },
};
export const viewport: Viewport = { viewportFit: "cover", themeColor: [{ media: "(prefers-color-scheme: light)", color: "#e9f0ee" }, { media: "(prefers-color-scheme: dark)", color: "#0c1413" }] };

/** Rendered per request: the Content-Security-Policy nonce from src/proxy.ts only reaches pages rendered after it ran. */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>{children}<PwaRegister /></body>
    </html>
  );
}
