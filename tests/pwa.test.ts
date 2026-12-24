import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import manifest from "@/app/manifest";
import { viewport } from "@/app/layout";
import { config as middlewareConfig } from "@/middleware";

const pub = (p: string) => path.join(process.cwd(), "public", p);

function pngSize(file: string) {
  const b = fs.readFileSync(file);
  expect(b.subarray(1, 4).toString()).toBe("PNG");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe("PWA суулгах боломж", () => {
  it("manifest нь standalone, монгол хэлтэй, 192/512/maskable дүрстэй", () => {
    const m = manifest();
    expect(m).toMatchObject({ name: "Mixel", display: "standalone", start_url: "/", lang: "mn", background_color: "#FFFFFF" });
    const sizes = (m.icons ?? []).map((i) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toEqual(expect.arrayContaining(["192x192:any", "512x512:any", "512x512:maskable"]));
    for (const icon of m.icons ?? []) {
      const [w, h] = String(icon.sizes).split("x").map(Number);
      expect(pngSize(pub(icon.src))).toEqual({ w, h });
    }
    expect(pngSize(pub("icons/apple-touch-icon.png"))).toEqual({ w: 180, h: 180 });
  });

  it("лого нь эх хувийн харьцааг хадгалсан (сунгаагүй)", () => {
    const { w, h } = pngSize(pub("brand/mixel-logo.png"));
    expect(Math.abs(w / h - 1898 / 938)).toBeLessThan(0.02);
  });

  it("service worker нууц өгөгдөл кэшлэхгүй: POST, хуудас, өгөгдлийн хүсэлтийг сүлжээгээр", () => {
    const sw = fs.readFileSync(pub("sw.js"), "utf8");
    expect(sw).toContain('if (req.method !== "GET") return;');
    expect(sw).toMatch(/req\.mode === "navigate"[\s\S]*fetch\(req\)\.catch/);
    // only static paths are ever put into the cache
    expect(sw).toMatch(/isStaticAsset\(url\)[\s\S]*caches\.open\(VERSION\)\.then\(\(c\) => c\.put/);
    // the cache is only ever written for static assets (the deep-link allowlist
    // in notificationclick mentions /tasks, but nothing from there is cached)
    expect(sw.match(/c\.put\(/g)?.length).toBe(1);
    expect(sw).not.toMatch(/\/api\//);
    // development registration never caches
    expect(sw).toMatch(/DEV[\s\S]*return;/);
    expect(fs.existsSync(pub("offline.html"))).toBe(true);
  });

  it("гар утасны viewport: safe area (cover), гарны резайз", () => {
    expect(viewport).toMatchObject({ width: "device-width", viewportFit: "cover", interactiveWidget: "resizes-content" });
  });

  it("manifest, sw, дүрсүүд нэвтрэлтгүй хандах боломжтой", () => {
    const re = new RegExp(`^${middlewareConfig.matcher[0]}$`);
    for (const p of ["/manifest.webmanifest", "/sw.js", "/icons/icon-192.png", "/brand/mixel-logo.png", "/offline.html"]) expect(re.test(p)).toBe(false);
    // /login and /activate pass through the middleware (for the trusted path header) but are public:
    const mw = fs.readFileSync(path.join(process.cwd(), "src/middleware.ts"), "utf8");
    expect(mw).toContain("const PUBLIC = /^\\/(login|activate)(\\/|$)/;");
    for (const p of ["/", "/tasks", "/requests", "/management", "/management/timely", "/account"]) expect(re.test(p)).toBe(true);
  });

  it("гарахад төхөөрөмж дээрх кэш, хадгалсан өгөгдлийг цэвэрлэнэ", () => {
    const action = fs.readFileSync(path.join(process.cwd(), "src/app/actions/auth.ts"), "utf8");
    expect(action).toMatch(/destroySession\(\);\s*redirect\("\/login\?bye=1"\)/);
    const cleanup = fs.readFileSync(path.join(process.cwd(), "src/app/login/logout-cleanup.tsx"), "utf8");
    expect(cleanup).toContain("caches.delete");
    expect(cleanup).toContain("localStorage.clear()");
    expect(cleanup).toContain("sessionStorage.clear()");
  });
});
