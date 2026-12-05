"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  Award, BarChart3, Bell, BellRing, Briefcase, Compass, FileText, Home, LogOut, Menu, MessageCircle, Radar, Settings, Shield, Sheet, Upload, UserRound,
  Users, UsersRound, X, type LucideIcon,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { setModeAction, switchWorkspaceAction } from "@/app/(app)/mode-actions";
import type { Mode } from "@/lib/session";

type Item = { href: string; label: string; Icon: LucideIcon; manager?: boolean; badge?: "overdue" | "unread"; tab?: boolean };

const CLIENTS: Item[] = [
  { href: "/", label: "Today", Icon: Home, tab: true },
  { href: "/discover", label: "Discover", Icon: Radar, tab: true },
  { href: "/leads", label: "Leads", Icon: Users, tab: true },
  { href: "/followups", label: "Follow-ups", Icon: Bell, badge: "overdue", tab: true },
  { href: "/team", label: "Team", Icon: UsersRound, manager: true },
  { href: "/insights", label: "Insights", Icon: BarChart3 },
  { href: "/documents", label: "Documents", Icon: FileText },
  { href: "/import", label: "Import", Icon: Upload },
  { href: "/integrations", label: "Google Sheets", Icon: Sheet, manager: true },
];
const WORK: Item[] = [
  { href: "/", label: "Today", Icon: Home, tab: true },
  { href: "/jobs", label: "Jobs", Icon: Compass, tab: true },
  { href: "/applications", label: "Applications", Icon: Briefcase, tab: true },
  { href: "/followups", label: "Follow-ups", Icon: Bell, badge: "overdue", tab: true },
  { href: "/opportunities", label: "Opportunities", Icon: Award },
  { href: "/documents", label: "Documents", Icon: FileText },
  { href: "/assistant", label: "Assistant", Icon: MessageCircle },
  { href: "/profile", label: "Career profile", Icon: UserRound },
  { href: "/insights", label: "Insights", Icon: BarChart3 },
  { href: "/import", label: "Import", Icon: Upload },
];
const SHARED: Item[] = [
  { href: "/notifications", label: "Alerts", Icon: BellRing, badge: "unread" },
  { href: "/settings", label: "Settings", Icon: Settings },
];

type Counts = { overdue: number; unread: number };
type Props = {
  name: string; role: string; isManager: boolean; isAdmin: boolean; counts: Counts; mode: Mode;
  workspace: { id: string; name: string }; workspaces: { id: string; name: string }[];
};

function useActive() {
  const p = usePathname();
  return (href: string) => (href === "/" ? p === "/" : p === href || p.startsWith(`${href}/`) || (href === "/applications" && p.startsWith("/leads/")));
}
const itemsFor = (mode: Mode, isManager: boolean, isAdmin: boolean) => {
  const base = (mode === "work" ? WORK : CLIENTS).filter((i) => isManager || !i.manager);
  return { main: base, shared: [...SHARED, ...(isAdmin ? [{ href: "/admin", label: "Admin", Icon: Shield }] : [])] };
};

function ModeSwitch({ mode }: { mode: Mode }) {
  const [pending, start] = useTransition();
  return (
    <div className="modesw" role="radiogroup" aria-label="Mode" aria-busy={pending}>
      {(["work", "clients"] as const).map((m) => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} disabled={pending}
          onClick={() => mode !== m && start(() => setModeAction(m))}>
          {m === "work" ? "Find work" : "Find clients"}
        </button>
      ))}
    </div>
  );
}

function WorkspaceSwitch({ workspace, workspaces }: Pick<Props, "workspace" | "workspaces">) {
  const [pending, start] = useTransition();
  if (workspaces.length < 2) return <div className="wsname" title={workspace.name}>{workspace.name}</div>;
  return (
    <label className="wssel">
      <span className="sr">Workspace</span>
      <select value={workspace.id} disabled={pending} onChange={(e) => { const id = e.target.value; start(() => switchWorkspaceAction(id)); }}>
        {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </label>
  );
}

async function signOut(router: ReturnType<typeof useRouter>) {
  await authClient.signOut();
  router.replace("/login");
  router.refresh();
}

export function SideNav(p: Props) {
  const on = useActive();
  const router = useRouter();
  const { main, shared } = itemsFor(p.mode, p.isManager, p.isAdmin);
  const link = ({ href, label, Icon, badge }: Item) => (
    <Link key={href} href={href} className={on(href) ? "on" : ""} aria-current={on(href) ? "page" : undefined}>
      <Icon size={18} aria-hidden />{label}
      {badge && p.counts[badge] > 0 && <span className={`pill ${badge === "overdue" ? "crit" : "acc"} num`} style={{ marginLeft: "auto" }}>{p.counts[badge]}</span>}
    </Link>
  );
  return (
    <nav className="side glass" aria-label="Primary">
      <div className="brand"><span className="logo" aria-hidden><PursuitMark /></span>Pursuit</div>
      <WorkspaceSwitch workspace={p.workspace} workspaces={p.workspaces} />
      <ModeSwitch mode={p.mode} />
      <div className="navgroup">{main.map(link)}</div>
      <span className="spacer" />
      <div className="navgroup">{shared.map(link)}</div>
      <div className="me"><span className="av" aria-hidden>{p.name.slice(0, 1).toUpperCase()}</span><span><b>{p.name}</b><small>{p.role}</small></span>
        <button type="button" className="iconbtn" aria-label="Sign out" title="Sign out" onClick={() => signOut(router)}><LogOut size={16} /></button>
      </div>
    </nav>
  );
}

export function TabBar(p: Props) {
  const on = useActive();
  const router = useRouter();
  const pathname = usePathname();
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean) => setOpenOn(v ? pathname : null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenOn(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  const { main, shared } = itemsFor(p.mode, p.isManager, p.isAdmin);
  const tabs = main.filter((i) => i.tab).slice(0, 4);
  const rest = [...main.filter((i) => !tabs.includes(i)), ...shared];
  const unread = p.counts.unread;
  return (
    <>
      <nav className="tabbar" aria-label="Primary mobile" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, 1fr)` }}>
        {tabs.map(({ href, label, Icon, badge }) => (
          <Link key={href} href={href} className={on(href) ? "on" : ""} aria-current={on(href) ? "page" : undefined}>
            <Icon size={20} aria-hidden />{label}
            {badge && p.counts[badge] > 0 && <span className="badge num">{p.counts[badge]}</span>}
          </Link>
        ))}
        <button type="button" className={open ? "on" : ""} aria-expanded={open} aria-controls="more-sheet" onClick={() => setOpen(!open)}>
          {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}More
          {unread > 0 && !open && <span className="badge num">{unread}</span>}
        </button>
      </nav>
      {open && (
        <>
          <div className="sheet-scrim" onClick={() => setOpen(false)} aria-hidden />
          <div id="more-sheet" className="sheet moresheet" role="dialog" aria-label="More">
            <WorkspaceSwitch workspace={p.workspace} workspaces={p.workspaces} />
            <ModeSwitch mode={p.mode} />
            <div className="moregrid">
              {rest.map(({ href, label, Icon, badge }) => (
                <Link key={href} href={href} className={on(href) ? "on" : ""}>
                  <Icon size={18} aria-hidden />{label}
                  {badge && p.counts[badge] > 0 && <span className="pill acc num" style={{ marginLeft: "auto" }}>{p.counts[badge]}</span>}
                </Link>
              ))}
            </div>
            <button type="button" className="chip" onClick={() => signOut(router)}><LogOut size={16} aria-hidden />Sign out</button>
          </div>
        </>
      )}
    </>
  );
}

/** Pursuit mark: two arrows converging on one point, the shared target of both modes. */
export function PursuitMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 6l9 6-9 6" /><path d="M12 6l9 6-9 6" />
    </svg>
  );
}

export function SignOutButton() {
  const router = useRouter();
  return <button type="button" className="chip" onClick={() => signOut(router)}>Sign out</button>;
}
