// Browser check of the running app (no extra dependencies): drives an
// installed Microsoft Edge / Google Chrome in headless mode over the DevTools
// protocol, opens every page at phone and desktop width and checks:
//   * HTTP 200 for the signed-in administrator, 404 for a non-administrator on /management;
//   * no horizontal scrolling;
//   * no visible UUIDs (internal ids must never be shown);
//   * no server error page.
// Screenshots go to ui-check-output/ (ignored by Git).
//
//   npm run build && npm start          (another terminal)
//   npm run test:e2e                    (or: npx tsx scripts/ui-check.ts --base=http://localhost:3000)
//
// Development/test only: it creates a 20-minute session for an existing
// administrator directly in the database and deletes it at the end.
import "./load-env";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { PrismaClient } from "@prisma/client";

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const BASE = (arg("base") ?? "http://localhost:3000").replace(/\/+$/, "");
const OUT = path.resolve("ui-check-output");
const PORT = 9333;
const prisma = new PrismaClient();
const sha256 = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

const PAGES = [
  "/",
  "/tasks",
  "/tasks/new",
  "/requests",
  "/account",
  "/management",
  "/management/tasks",
  "/management/employees",
  "/management/employees/new",
  "/management/permissions",
  "/management/notifications",
  "/management/notifications?tab=recurring",
  "/management/notifications/new",
  "/management/notifications/history",
  "/management/audit-logs",
  "/management/timely",
  "/management/settings",
  "/management/sales-analytics",
  "/management/sales-analytics?tab=products",
  "/management/sales-analytics?tab=products&measure=amount",
  "/management/sales-analytics?tab=channels",
  "/management/sales-analytics?tab=reps",
  "/management/sales-analytics?tab=customers",
  "/management/sales-analytics?tab=invoices",
  "/management/sales-analytics?tab=sync",
  "/management/sales-analytics?tab=settings",
];
const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844, mobile: true, scale: 2 },
  { name: "desktop", width: 1366, height: 900, mobile: false, scale: 1 },
];
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

function browserPath(): string {
  const candidates = [
    process.env.BROWSER_PATH,
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean) as string[];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error("Edge/Chrome олдсонгүй. BROWSER_PATH тохируулна уу.");
  return found;
}

async function session(role: "SYSTEM_ADMIN" | "EMPLOYEE_ONLY") {
  const where =
    role === "SYSTEM_ADMIN"
      ? { isActive: true, employmentStatus: "ACTIVE", passwordHash: { not: null }, roles: { some: { role: { code: "SYSTEM_ADMIN" } } } }
      : { isActive: true, employmentStatus: "ACTIVE", passwordHash: { not: null }, roles: { none: { role: { code: { in: ["SYSTEM_ADMIN"] } } } } };
  const e = await prisma.employee.findFirst({ where, select: { id: true } });
  if (!e) return null;
  const token = crypto.randomBytes(32).toString("base64url");
  await prisma.session.create({ data: { tokenHash: sha256(token), employeeId: e.id, expiresAt: new Date(Date.now() + 20 * 60_000), userAgent: "ui-check" } });
  return { token, employeeId: e.id };
}

class Cdp {
  private id = 0;
  private waiters = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  private listeners: ((m: { method: string; params: unknown }) => void)[] = [];
  constructor(private ws: WebSocket) {
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && this.waiters.has(m.id)) {
        this.waiters.get(m.id)!(m);
        this.waiters.delete(m.id);
      } else if (m.method) this.listeners.forEach((l) => l(m));
    });
  }
  static async connect(url: string) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.addEventListener("open", res, { once: true });
      ws.addEventListener("error", rej, { once: true });
    });
    return new Cdp(ws);
  }
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) =>
      this.waiters.set(id, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result as T))),
    );
  }
  once(method: string, timeoutMs = 20_000) {
    return new Promise<void>((res) => {
      const t = setTimeout(res, timeoutMs);
      const l = (m: { method: string }) => {
        if (m.method === method) {
          clearTimeout(t);
          this.listeners = this.listeners.filter((x) => x !== l);
          res();
        }
      };
      this.listeners.push(l);
    });
  }
  close() {
    this.ws.close();
  }
}

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") throw new Error("Production орчинд ажиллуулахгүй.");
  const ping = await fetch(`${BASE}/login`).catch(() => null);
  if (!ping) throw new Error(`${BASE} ажиллахгүй байна. Эхлээд апп-аа асаана уу (npm start).`);
  fs.mkdirSync(OUT, { recursive: true });
  const admin = await session("SYSTEM_ADMIN");
  if (!admin) throw new Error("Идэвхтэй системийн админ алга (npm run admin:create).");
  const employee = await session("EMPLOYEE_ONLY");
  const failures: string[] = [];
  const created = [admin, employee].filter(Boolean) as { token: string }[];

  try {
    const someone = await prisma.employee.findFirst({ select: { id: true }, orderBy: { createdAt: "asc" } });
    // Drill-down pages when BTGT data exists (ids are internal, never shown).
    const [order, product, customer] = await Promise.all([
      prisma.btgtOrder.findFirst({ where: { detailStatus: "DONE" }, select: { id: true } }),
      prisma.btgtProduct.findFirst({ select: { id: true } }),
      prisma.btgtCustomer.findFirst({ select: { id: true } }),
    ]);
    const pages = [
      ...PAGES,
      ...(someone ? [`/management/employees/${someone.id}`] : []),
      ...(order ? [`/management/sales-analytics/invoices/${order.id}`] : []),
      ...(product ? [`/management/sales-analytics?tab=products&productId=${product.id}`] : []),
      ...(customer ? [`/management/sales-analytics?tab=customers&customerId=${customer.id}`] : []),
    ];

    // 1) Plain HTTP status checks.
    const status = async (p: string, token: string | null) =>
      (await fetch(`${BASE}${p}`, { headers: token ? { cookie: `mixel_session=${token}` } : {}, redirect: "manual" })).status;
    for (const p of pages) {
      const s = await status(p, admin.token);
      if (s !== 200) failures.push(`HTTP ${s}: ${p} (админ)`);
    }
    {
      const r = await fetch(`${BASE}/api/management/sales-analytics/export?type=summary`, { headers: { cookie: `mixel_session=${admin.token}` }, redirect: "manual" });
      const ok = r.status === 200 && (r.headers.get("content-type") ?? "").includes("spreadsheetml");
      const body = ok ? Buffer.from(await r.arrayBuffer()) : null;
      if (!ok || !body || body.subarray(0, 2).toString() !== "PK") failures.push(`Excel тайлан татагдсангүй (HTTP ${r.status})`);
    }
    if ((await status("/management", null)) !== 307) failures.push("/management нэвтрээгүй хэрэглэгчийг /login руу шилжүүлсэнгүй");
    if (employee) {
      for (const p of ["/management", "/management/timely", "/management/notifications/new", "/management/sales-analytics"]) {
        const s = await status(p, employee.token);
        if (s !== 404) failures.push(`HTTP ${s}: ${p} энгийн ажилтанд нээгдлээ (404 байх ёстой)`);
      }
      const ex = await status("/api/management/sales-analytics/export?type=summary", employee.token);
      if (ex !== 404) failures.push(`HTTP ${ex}: Excel татах эндпоинт энгийн ажилтанд нээгдлээ (404 байх ёстой)`);
    }

    // 2) Rendering in a real browser.
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mixel-ui-"));
    const proc = spawn(browserPath(), ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "about:blank"], { stdio: "ignore" });
    try {
      let target: { webSocketDebuggerUrl: string } | null = null;
      for (let i = 0; i < 50 && !target; i++) {
        await new Promise((r) => setTimeout(r, 200));
        target = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })
          .then((r) => r.json())
          .catch(() => null);
      }
      if (!target) throw new Error("Хөтөч рүү холбогдож чадсангүй.");
      const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
      await cdp.send("Page.enable");
      await cdp.send("Network.enable");
      await cdp.send("Network.setCookie", { name: "mixel_session", value: admin.token, url: BASE, httpOnly: true });

      const shots = [...pages.map((p) => ({ p, auth: true })), { p: "/login", auth: false }];
      for (const vp of VIEWPORTS) {
        await cdp.send("Emulation.setDeviceMetricsOverride", { width: vp.width, height: vp.height, deviceScaleFactor: vp.scale, mobile: vp.mobile });
        await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: vp.mobile });
        for (const { p, auth } of shots) {
          if (!auth) await cdp.send("Network.deleteCookies", { name: "mixel_session", url: BASE });
          const loaded = cdp.once("Page.loadEventFired");
          await cdp.send("Page.navigate", { url: `${BASE}${p}` });
          await loaded;
          await new Promise((r) => setTimeout(r, 400));
          const { result } = await cdp.send<{ result: { value: { sw: number; iw: number; text: string; h1: string; path: string } } }>("Runtime.evaluate", {
            expression: "({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, text: document.body.innerText, path: location.pathname, h1: (document.querySelector('main h1')||document.querySelector('h1')||{}).innerText||'' })",
            returnByValue: true,
          });
          const v = result.value;
          const label = `${vp.name} ${p}`;
          if (auth && v.path === "/login") failures.push(`Нэвтрэх хуудас руу шилжлээ: ${label}`);
          if (v.sw > v.iw + 1) failures.push(`Хэвтээ гүйлгээ (${v.sw}px > ${v.iw}px): ${label}`);
          if (UUID.test(v.text)) failures.push(`Дотоод ID харагдаж байна: ${label}`);
          if (/Application error|Алдаа гарлаа|This page could not be found|Хуудас олдсонгүй/i.test(v.text)) failures.push(`Алдааны хуудас: ${label}`);
          const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
          const file = `${vp.name}${p.replace(/[/?=&]+/g, "_") || "_home"}.png`;
          fs.writeFileSync(path.join(OUT, file), Buffer.from(shot.data, "base64"));
          console.log(`${failures.some((f) => f.endsWith(label)) ? "АЛДАА" : "OK   "} ${label.padEnd(52)} ${v.h1}`);
          if (!auth) await cdp.send("Network.setCookie", { name: "mixel_session", value: admin.token, url: BASE, httpOnly: true });
        }
      }
      cdp.close();
    } finally {
      proc.kill();
      await new Promise((r) => setTimeout(r, 500));
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  } finally {
    await prisma.session.deleteMany({ where: { tokenHash: { in: created.map((c) => sha256(c.token)) } } });
  }

  console.log(`\nДэлгэцийн зураг: ${OUT}`);
  if (failures.length) {
    console.log(`\n${failures.length} асуудал:`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else console.log("Бүх шалгалт амжилттай.");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
