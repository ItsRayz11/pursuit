"use client";
import { useSyncExternalStore } from "react";
import { TARGET_KEY, pickTarget, type WaTarget } from "@/lib/whatsapp/link";

const EVENT = "wa-target";
const saved = () => { try { return localStorage.getItem(TARGET_KEY); } catch { return null; } };
const coarse = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); };
}

/** Where "Open in WhatsApp" opens on this device. The server render assumes a computer; the browser corrects it at once. */
export function useWaTarget(): WaTarget {
  return useSyncExternalStore(subscribe, () => pickTarget(coarse(), saved()), () => "web");
}

/** This computer's saved choice (the app always wins on a phone). */
export function useSavedTarget(): ["web" | "desktop", (t: "web" | "desktop") => boolean] {
  const v = useSyncExternalStore(subscribe, () => (saved() === "desktop" ? "desktop" : "web"), () => "web" as const);
  const set = (t: "web" | "desktop") => {
    let ok = true;
    try { localStorage.setItem(TARGET_KEY, t); } catch { ok = false; } // storage blocked: the default stays
    window.dispatchEvent(new Event(EVENT));
    return ok;
  };
  return [v, set];
}
