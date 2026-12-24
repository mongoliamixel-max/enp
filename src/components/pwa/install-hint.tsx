"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { captureInstallPrompt, isStandalone, looksLikeIos } from "./pwa-env";

const KEY = "mixel-install-hint-dismissed";

/** Small, dismissible suggestion to install the app (never shown inside the installed app). */
export function InstallHint() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    captureInstallPrompt();
    const update = () => {
      let dismissed = false;
      try {
        dismissed = localStorage.getItem(KEY) === "1";
      } catch {}
      setShow(!dismissed && !isStandalone() && (Boolean(window.__mixelInstallPrompt) || looksLikeIos()));
    };
    update();
    window.addEventListener("mixel-install-available", update);
    return () => window.removeEventListener("mixel-install-available", update);
  }, []);
  if (!show) return null;
  return (
    <div role="note" className="mb-3 flex items-center gap-3 rounded-[var(--radius-md)] border border-primary/20 bg-primary-soft px-3 py-2 text-sm">
      <span className="flex-1">Mixel-ийг утсандаа суулгавал мэдэгдэл хүлээн авч, апп шиг нээнэ.</span>
      <Link href="/account#install" className="font-semibold text-primary">Суулгах</Link>
      <button
        type="button"
        aria-label="Хаах"
        className="px-1 text-lg leading-none text-muted-foreground"
        onClick={() => {
          try {
            localStorage.setItem(KEY, "1");
          } catch {}
          setShow(false);
        }}
      >
        ×
      </button>
    </div>
  );
}
