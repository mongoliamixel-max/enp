// PWA and client-security checks (ports of tests/pwa.test.ts for the Vite build).
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

const root = path.resolve(__dirname, "..");
const pub = (p: string) => path.join(root, "public", p);
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

function pngSize(file: string) {
  const b = fs.readFileSync(file);
  expect(b.subarray(1, 4).toString()).toBe("PNG");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

describe("PWA суулгах боломж", () => {
  it("manifest нь standalone, монгол хэлтэй, 192/512/maskable дүрстэй", () => {
    const m = JSON.parse(fs.readFileSync(pub("manifest.webmanifest"), "utf8"));
    expect(m).toMatchObject({ name: "Mixel", display: "standalone", start_url: "/", lang: "mn", background_color: "#FFFFFF" });
    const sizes = (m.icons ?? []).map((i: { sizes: string; purpose: string }) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toEqual(expect.arrayContaining(["192x192:any", "512x512:any", "512x512:maskable"]));
    for (const icon of m.icons as { src: string; sizes: string }[]) {
      const [w, h] = icon.sizes.split("x").map(Number);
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
    expect(sw).toMatch(/isStaticAsset\(url\)[\s\S]*caches\.open\(VERSION\)\.then\(\(c\) => c\.put/);
    expect(sw.match(/c\.put\(/g)?.length).toBe(1);
    expect(sw).not.toMatch(/\/api\//);
    // Vite-ийн hash-тай build файлууд /assets/ дор (Next.js-ийн /_next/static/ биш)
    expect(sw).toContain(`url.pathname.startsWith("/assets/")`);
    expect(sw).not.toContain("/_next/");
    expect(sw).toMatch(/DEV[\s\S]*return;/);
    expect(fs.existsSync(pub("offline.html"))).toBe(true);
  });

  it("гар утасны viewport: safe area (cover), гарны резайз", () => {
    expect(read("index.html")).toContain('content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"');
  });

  it("гарахад төхөөрөмж дээрх кэш, хадгалсан өгөгдлийг цэвэрлэнэ", () => {
    const cleanup = read("src/app/login/logout-cleanup.tsx");
    expect(cleanup).toContain("caches.delete");
    expect(cleanup).toContain("localStorage.clear()");
    expect(cleanup).toContain("sessionStorage.clear()");
  });
});

describe("Нууц мэдээлэл хөтчид хүрэхгүй", () => {
  it("frontend эх код сервер модуль, Prisma, нууц орчны хувьсагч импортлохгүй", () => {
    for (const f of walk(path.join(root, "src")).filter((x) => /\.(ts|tsx)$/.test(x))) {
      const s = fs.readFileSync(f, "utf8");
      expect(s, f).not.toMatch(/from ["']@\/server|@prisma\/client|import\.meta\.env\.(?!VITE_PUBLIC_|DEV|PROD|MODE)/);
      expect(s, f).not.toMatch(/process\.env\.(?!NODE_ENV)/);
    }
  });

  it("Vite зөвхөн VITE_PUBLIC_ угтвартай хувьсагчийг гаргана", () => {
    expect(read("vite.config.ts")).toContain('envPrefix: "VITE_PUBLIC_"');
  });

  it("build хийсэн багцад нууц утга (локал .env-ийн утгууд, private key) байхгүй", () => {
    const dist = path.join(root, "dist");
    if (!fs.existsSync(dist)) return; // `npm run build` runs before packaging
    // Values only (names may appear in admin help text). Never printed on failure.
    const SECRET = /(SECRET|PASSWORD|PRIVATE|API_KEY|TOKEN|ENCRYPTION_KEY|DATABASE_URL)/;
    const values: string[] = [];
    for (const envFile of [path.join(root, "../backend/.env"), path.join(root, "../../.env")]) {
      if (!fs.existsSync(envFile)) continue;
      for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*"?([^"#]*)"?/.exec(line);
        if (m && SECRET.test(m[1]) && m[2].trim().length >= 8) values.push(m[2].trim());
      }
    }
    const pem = /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/]{20}/;
    for (const file of walk(dist).filter((x) => /\.(js|html|css|json|webmanifest)$/.test(x))) {
      const text = fs.readFileSync(file, "utf8");
      expect(pem.test(text), file).toBe(false);
      expect(values.some((v) => text.includes(v)), `${file} contains a secret value from .env`).toBe(false);
    }
  });
});
