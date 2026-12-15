"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Check, Download, Share, X } from "lucide-react";

type Prompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
const EVENT = "pursuit-install";
let deferred: Prompt | null = null;
// Set when the browser reports the app was installed from this tab: the tab itself stays a browser tab, not the app.
let added = false;

// Chrome fires this once, early, often before any component mounts, so it is caught when this module loads.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as Prompt; window.dispatchEvent(new Event(EVENT)); });
  window.addEventListener("appinstalled", () => { deferred = null; added = true; window.dispatchEvent(new Event(EVENT)); });
}

type State = "installed" | "added" | "prompt" | "ios" | "menu";
const read = (): State => {
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  if (standalone) return "installed";
  if (added) return "added";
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

type Device = "android" | "ios" | "desktop";
const device = (): Device => {
  if (read() === "ios") return "ios";
  return /Android/i.test(navigator.userAgent) ? "android" : window.matchMedia?.("(pointer: coarse)").matches ? "android" : "desktop";
};
const useDevice = () => useSyncExternalStore(sub, device, () => "desktop" as Device);
const noSub = () => () => {};
const origin = () => window.location.origin;

/** A QR code of this site's address, drawn here: the address is never sent anywhere to make it. */
function Qr({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    import("qrcode").then((q) => q.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" }))
      .then((svg) => { if (live) setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`); })
      .catch((e) => console.warn("QR code not drawn", e));
    return () => { live = false; };
  }, [url]);
  // A data: URL drawn in the browser; next/image has nothing to optimise.
  // eslint-disable-next-line @next/next/no-img-element
  return <div className="app-qr">{src ? <img src={src} width={132} height={132} alt={`QR code for ${url}`} /> : null}</div>;
}

const AndroidSteps = () => <>In Chrome, tap <b>⋮</b> (top right), then <b>Install app</b> or <b>Add to Home screen</b>.</>;

/** Settings: get Pursuit on a phone (or this computer) as an installed app. On a computer it shows a QR code to open it on the phone. */
export function MobileApp() {
  const s = useInstall();
  const d = useDevice();
  const url = useSyncExternalStore(noSub, origin, () => "");
  const host = url.replace(/^https?:\/\//, "");
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(""), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  // The clipboard needs a secure page (https or localhost); elsewhere say so instead of doing nothing.
  const copy = () => {
    if (!navigator.clipboard) { setCopied("fail"); return; }
    navigator.clipboard.writeText(url).then(() => setCopied("ok"), () => setCopied("fail"));
  };

  if (s === "installed") return <p className="sub app-ok"><Check size={16} aria-hidden /> You are using the Pursuit app on this device.</p>;
  if (s === "added") return <p className="sub app-ok" role="status"><Check size={16} aria-hidden /> Pursuit is installed on this device. Open it from your home screen or app list.</p>;
  return (
    <div className="app-get">
      <p className="sub">Pursuit installs from the browser: no app store needed. It opens full screen from your home screen, like any app.</p>
      {s === "prompt" && (
        <div className="set-row"><div>{d === "desktop" ? "Install on this computer" : "Install on this phone"}<small>One tap. You can remove it like any other app.</small></div>
          <div className="acts"><button type="button" className="chip primary" onClick={install}><Download size={16} aria-hidden />Download app</button></div>
        </div>
      )}
      {d === "desktop" ? (
        <div className="app-phone">
          {url && <Qr url={url} />}
          <div>
            <b>On your phone</b>
            <ol>
              <li>Scan this code with the camera, or open <button type="button" className="linkish" onClick={copy} aria-label={`Copy link ${host}`} title="Copy link">{host}</button>{copied && <span className="sub" role="status"> {copied === "ok" ? "Link copied." : "Copy did not work: type the address instead."}</span>}</li>
              <li>Sign in.</li>
              <li><b>Android:</b> <AndroidSteps /></li>
              <li><b>iPhone:</b> <IosSteps /></li>
            </ol>
          </div>
        </div>
      ) : s !== "prompt" && (
        <div className="set-row"><div>Add to your home screen<small>{d === "ios" ? <IosSteps /> : <AndroidSteps />}</small></div></div>
      )}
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
