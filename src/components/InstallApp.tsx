"use client";
import { useEffect, useSyncExternalStore } from "react";
import { Download, Share, X } from "lucide-react";

type Prompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
const EVENT = "pursuit-install";
let deferred: Prompt | null = null;

// Chrome fires this once, early, often before any component mounts, so it is caught when this module loads.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as Prompt; window.dispatchEvent(new Event(EVENT)); });
  window.addEventListener("appinstalled", () => { deferred = null; window.dispatchEvent(new Event(EVENT)); });
}

type State = "installed" | "prompt" | "ios" | "menu";
const read = (): State => {
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  if (standalone) return "installed";
  if (deferred) return "prompt";
  // iPhone and iPad have no install prompt: Safari's Share menu adds it. iPadOS reports itself as a Mac with touch.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return ios ? "ios" : "menu";
};
const sub = (cb: () => void) => { window.addEventListener(EVENT, cb); return () => window.removeEventListener(EVENT, cb); };
const useInstall = () => useSyncExternalStore(sub, read, () => "menu" as State);

async function install() {
  if (!deferred) return;
  const p = deferred;
  deferred = null;
  await p.prompt().catch((e) => console.warn("install prompt failed", e));
  window.dispatchEvent(new Event(EVENT));
}

/** Registers the service worker that makes Pursuit installable. It caches no lead data (see public/sw.js). Production only. */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((e) => console.warn("service worker not registered", e));
  }, []);
  return null;
}

const IosSteps = () => <>In Safari, tap <Share size={14} aria-label="Share" style={{ verticalAlign: "-2px" }} /> Share, then <b>Add to Home Screen</b>.</>;

/** Settings: how to put Pursuit on the home screen or desktop. */
export function InstallApp() {
  const s = useInstall();
  return (
    <div className="set-row">
      <div>Install Pursuit as an app<small>
        {s === "installed" ? "Pursuit is open as an installed app." : s === "ios" ? <IosSteps /> : s === "prompt" ? "Opens from your home screen or desktop like any app." : "Use your browser menu: Install app, or Add to Home screen."}
      </small></div>
      {s === "prompt" && <div className="acts"><button type="button" className="chip primary" onClick={install}><Download size={16} aria-hidden />Install</button></div>}
    </div>
  );
}

const HIDE = "install-hint-hidden";
const hidden = () => { try { return localStorage.getItem(HIDE) === "1"; } catch { return true; } };

/** Once, on a phone that can install Pursuit: a small dismissible hint. */
export function InstallHint() {
  const s = useInstall();
  const show = useSyncExternalStore(sub, () => !hidden() && Boolean(window.matchMedia?.("(pointer: coarse)").matches), () => false);
  if (!show || (s !== "prompt" && s !== "ios")) return null;
  const close = () => { try { localStorage.setItem(HIDE, "1"); } catch { /* shown again next time */ } window.dispatchEvent(new Event(EVENT)); };
  return (
    <div className="install-hint panel glass" role="note">
      <Download size={18} aria-hidden />
      <span>{s === "ios" ? <>Add Pursuit to your home screen. <IosSteps /></> : "Add Pursuit to your home screen for one-tap access."}</span>
      {s === "prompt" && <button type="button" className="chip primary" onClick={install}>Install</button>}
      <button type="button" className="chip icon-btn" onClick={close} aria-label="Hide this tip" title="Hide"><X size={16} aria-hidden /></button>
    </div>
  );
}
