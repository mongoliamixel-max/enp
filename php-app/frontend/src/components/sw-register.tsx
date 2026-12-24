"use client";
import { useEffect } from "react";

/**
 * Registers the service worker (root scope). It caches public static assets
 * only, never data. Under `next dev` it is registered as /sw.js?dev=1 and does
 * no caching at all — only Web Push handling, so push can be tested locally.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const url = process.env.NODE_ENV === "production" ? "/sw.js" : "/sw.js?dev=1";
    navigator.serviceWorker.register(url, { scope: "/", updateViaCache: "none" }).catch(() => {});
  }, []);
  return null;
}
