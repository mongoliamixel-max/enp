"use client";
import { useEffect } from "react";

/**
 * Runs once after logout (/login?bye=1): removes everything the browser may
 * still hold for the previous user — Cache Storage (the service worker caches
 * only public files, but we clear it anyway), local/session storage — and
 * unsubscribes Web Push in this browser and drops the query string so a
 * reload does not repeat it.
 */
export function LogoutCleanup() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("bye") !== "1") return;
    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch {}
    // The server already deactivated this browser's push subscription; also
    // remove it from the browser so the next user starts clean.
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => reg?.pushManager?.getSubscription()).then((sub) => sub?.unsubscribe()).catch(() => {});
    }
    if ("caches" in window) caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))).catch(() => {});
    url.searchParams.delete("bye");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, []);
  return null;
}
