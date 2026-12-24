"use client";
// Browser capability detection for installation and Web Push (no assumptions
// from the user agent except to choose which instructions to show).

export type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

declare global {
  interface Window {
    __mixelInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** Only used to pick the iPhone/iPad instructions. */
export function looksLikeIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Remember the browser's install prompt (Android/Chromium) for a later deliberate click. */
export function captureInstallPrompt() {
  if (typeof window === "undefined" || (window as Window & { __mixelPromptHooked?: boolean }).__mixelPromptHooked) return;
  (window as Window & { __mixelPromptHooked?: boolean }).__mixelPromptHooked = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    window.__mixelInstallPrompt = e as BeforeInstallPromptEvent;
    window.dispatchEvent(new Event("mixel-install-available"));
  });
  window.addEventListener("appinstalled", () => {
    window.__mixelInstallPrompt = null;
    window.dispatchEvent(new Event("mixel-install-available"));
  });
}
