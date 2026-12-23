// BTGT synchronisation queue against the test database with a FAKE source
// (sanitized fixtures): idempotency, retry, resume, cancel, rate limit,
// duplicate job prevention and channel classification.
import { beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { prisma } from "@/server/db";
import { resetDb } from "./helpers";
import { btgtEnv } from "@/server/btgt/config";
import { BtgtClient, type BtgtSource } from "@/server/btgt/client";
import { BtgtHttpError, BtgtRateLimitError } from "@/server/btgt/http";
import { continueActiveSync, cancelSyncJob, createSyncJob, jobProgress, retryFailedTasks, runSyncBatch, scheduledBtgtSync, SyncError } from "@/server/btgt/sync";
import { reclassifyOrders } from "@/server/btgt/classify";

const fx = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures/btgt", name), "utf8");
const NOW = new Date("2026-12-23T04:00:00Z");

/** Fake BTGT: every shipment has the same two orders; every invoice is the 6-line fixture. */
class FakeSource implements BtgtSource {
  requests = 0;
  fail: Record<string, Error | undefined> = {};
  pages: string[] = [];
  async shipmentList() {
    this.requests++;
    return fx("closed-order-list.html");
  }
  async page(p: string) {
    this.requests++;
    this.pages.push(p);
    const err = this.fail[p];
    if (err) throw err;
    if (/ShopClosedOrderList\/5001/.test(p)) return fx("shop-closed-order-list.html");
    if (/ShopClosedOrderList/.test(p)) return "<html><body><table><tr><th>Падаан</th></tr></table></body></html>";
    return fx("invoice.html");
  }
}

async function drain(src: BtgtSource, max = 20) {
  let last;
  for (let i = 0; i < max; i++) {
    last = await runSyncBatch({ source: src, maxRequests: 50, now: NOW });
    if (last.jobStatus !== "RUNNING" || last.status === "DEFERRED") break;
  }
  return last!;
}

describe("BTGT синк", () => {
  beforeEach(async () => {
    await resetDb();
    process.env.BTGT_REQUEST_DELAY_MS = "0";
  });

  it("persists only a verified encrypted session and reuses it across clients", async () => {
    const env = { ...btgtEnv(), username: "fixture", password: "fixture-password", sessionKey: "fixture-session-key" };
    const client = new BtgtClient(env, async (url, init) => {
      if (init.method === "POST") return new Response("ok", { headers: { "Set-Cookie": "sid=fixture-token; Secure; Path=/" } });
      return new Response(url.endsWith("ClosedOrderList") ? fx("closed-order-list.html") : fx("login.html"));
    });
    await client.login();
    const row = await prisma.btgtConnection.findUniqueOrThrow({ where: { id: "default" } });
    expect(row.sessionData).toBeTruthy();
    expect(row.sessionData).not.toContain("fixture-token");
    const restored = new BtgtClient(env, async (_, init) => {
      expect(new Headers(init.headers).get("cookie")).toBe("sid=fixture-token");
      return new Response(fx("closed-order-list.html"));
    });
    await restored.shipmentList("2026-12-22", "2026-12-22");
    expect(restored.requests).toBe(1);
  });

  it("ачилт → захиалга → падаан; дахин татахад давхардахгүй", async () => {
    const src = new FakeSource();
    const job = await createSyncJob({ from: "2026-12-20", to: "2026-12-21", now: NOW });
    const r = await drain(src);
    expect(r.jobStatus).toBe("COMPLETED");
    expect(await prisma.btgtShipment.count()).toBe(2);
    expect(await prisma.btgtOrder.count()).toBe(2);
    expect(await prisma.btgtProduct.count()).toBe(6);
    expect(await prisma.btgtOrderItem.count()).toBe(12);
    const agg = await prisma.btgtOrderItem.aggregate({ _sum: { totalQty: true, lineTotal: true }, where: { order: { externalId: "900001" } } });
    expect(agg._sum.totalQty?.toString()).toBe("14");
    expect(agg._sum.lineTotal?.toString()).toBe("102400");
    const order = await prisma.btgtOrder.findUniqueOrThrow({ where: { externalId: "900002" }, include: { orderTaker: true, deliveryPerson: true } });
    // separate amounts are preserved, roles are not merged
    expect(order.orderAmount?.toString()).toBe("50000");
    expect(order.deliveredAmount?.toString()).toBe("45000");
    expect(order.returnAmount?.toString()).toBe("5000");
    expect(order.invoiceAmount?.toString()).toBe("102400");
    expect(order.orderTaker?.name).toBe("Тест ХТ");
    expect(order.deliveryPerson?.name).toBe("Тест Борлуулагч");
    const p = await jobProgress(job.id);
    expect(p).toMatchObject({ status: "COMPLETED", shipmentsTotal: 2, shipmentsDone: 2, ordersFound: 2, ordersDone: 2, ordersFailed: 0, remaining: 0, percent: 100 });
    expect((await prisma.btgtConnection.findUnique({ where: { id: "default" } }))?.syncedThrough).toBe("2026-12-21");

    // Same range again: nothing duplicated.
    await createSyncJob({ from: "2026-12-20", to: "2026-12-21", now: NOW });
    expect((await drain(new FakeSource())).jobStatus).toBe("COMPLETED");
    expect(await prisma.btgtShipment.count()).toBe(2);
    expect(await prisma.btgtOrder.count()).toBe(2);
    expect(await prisma.btgtOrderItem.count()).toBe(12);
  });

  it("өөрчлөгдсөн падааны мөрүүдийг гүйлгээгээр солино", async () => {
    await createSyncJob({ from: "2026-12-20", to: "2026-12-20", now: NOW });
    await drain(new FakeSource());
    const changed = new FakeSource();
    const orig = changed.page.bind(changed);
    changed.page = async (p: string) => (/ViewOrder\/900001/.test(p) ? (await orig(p)).replace(/<tr><td>6<\/td>[\s\S]*?<\/tr>/, "") : orig(p));
    await createSyncJob({ from: "2026-12-20", to: "2026-12-20", now: NOW });
    await drain(changed);
    const items = await prisma.btgtOrderItem.findMany({ where: { order: { externalId: "900001" } } });
    expect(items).toHaveLength(5);
  });

  it("continues small batches and merges three overlapping imports by external ID", async () => {
    for (const [i, from] of ["2026-12-01", "2026-12-10", "2026-12-20"].entries()) {
      const src = new FakeSource();
      if (i > 0) {
        const page = src.page.bind(src);
        src.page = async path => (await page(path)).replace("900002", "900003").replace("102,400", "103,400");
      }
      const job = await createSyncJob({ from, to: "2026-12-21", now: NOW });
      const batch = () => runSyncBatch({ source: src, maxRequests: 1, now: NOW });
      await continueActiveSync(await batch(), batch, 0);
      expect(await jobProgress(job.id)).toMatchObject({ status: "COMPLETED", shipmentsTotal: 2, ordersFound: 2, ordersDone: 2 });
    }
    expect(await prisma.btgtOrder.count()).toBe(3);
    expect(await prisma.btgtOrderItem.count()).toBe(18);
    const updated = await prisma.btgtOrder.findUniqueOrThrow({ where: { externalId: "900001" } });
    expect(updated.orderAmount?.toString()).toBe("103400");
  });

  it("давхар идэвхтэй таталт үүсгэхгүй", async () => {
    await createSyncJob({ from: "2026-12-20", to: "2026-12-21", now: NOW });
    await expect(createSyncJob({ from: "2026-12-20", to: "2026-12-21", now: NOW })).rejects.toBeInstanceOf(SyncError);
  });

  it("алдаатай падаан: дахин оролдоод PARTIAL, дараа нь дахин оролдох", async () => {
    const src = new FakeSource();
    src.fail["/index.php/shop/index/ViewOrder/900002/2026-12-20"] = new BtgtHttpError("BTGT серверийн алдаа (500)", 500, true);
    const job = await createSyncJob({ from: "2026-12-20", to: "2026-12-21", now: NOW });
    await drain(src);
    // Retryable errors get backoff: make the task due again and run until it is final.
    for (let i = 0; i < 3; i++) {
      await prisma.btgtSyncTask.updateMany({ where: { jobId: job.id, status: "PENDING" }, data: { nextAttemptAt: new Date(0) } });
      await drain(src);
    }
    const p = await jobProgress(job.id);
    expect(p?.status).toBe("PARTIAL"); // never COMPLETED with a failed invoice
    expect(p?.ordersFailed).toBe(1);
    expect(p?.failedTasks).toBe(1);
    expect((await prisma.btgtOrder.findUniqueOrThrow({ where: { externalId: "900002" } })).detailStatus).toBe("FAILED");

    src.fail = {};
    expect(await retryFailedTasks(job.id)).toBe(1);
    expect((await drain(src)).jobStatus).toBe("COMPLETED");
  });

  it("тасарсан ажлыг (RUNNING, хугацаа хэтэрсэн) дахин үргэлжлүүлнэ", async () => {
    const job = await createSyncJob({ from: "2026-12-20", to: "2026-12-20", now: NOW });
    await prisma.btgtSyncJob.update({ where: { id: job.id }, data: { status: "RUNNING" } });
    await prisma.btgtSyncTask.updateMany({ where: { jobId: job.id }, data: { status: "RUNNING", startedAt: new Date(Date.now() - 60 * 60_000) } });
    expect((await drain(new FakeSource())).jobStatus).toBe("COMPLETED");
  });

  it("хүсэлтийн хязгаар: багцыг зогсоож, Retry-After хүртэл хойшлуулна", async () => {
    const src = new FakeSource();
    src.shipmentList = async () => {
      src.requests++;
      throw new BtgtRateLimitError(120_000, 429);
    };
    const job = await createSyncJob({ from: "2026-12-20", to: "2026-12-20", now: NOW });
    const r = await runSyncBatch({ source: src, now: NOW });
    expect(r.status).toBe("DEFERRED");
    const t = await prisma.btgtSyncTask.findFirstOrThrow({ where: { jobId: job.id } });
    expect(t.status).toBe("PENDING");
    expect(t.attempts).toBe(0);
    expect(t.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 100_000);
    // the next batch does not touch BTGT before then
    const again = await runSyncBatch({ source: src, now: NOW });
    expect(again.requests).toBe(0);
  });

  it("багц нэг удаад хязгаартай тооны хүсэлт явуулна", async () => {
    const src = new FakeSource();
    await createSyncJob({ from: "2026-12-20", to: "2026-12-21", now: NOW });
    const r = await runSyncBatch({ source: src, maxRequests: 2, now: NOW });
    expect(r.requests).toBe(2);
    expect(r.jobStatus).toBe("RUNNING");
  });

  it("цуцлах", async () => {
    const job = await createSyncJob({ from: "2026-12-20", to: "2026-12-21", now: NOW });
    await cancelSyncJob(job.id);
    expect((await jobProgress(job.id))?.status).toBe("CANCELLED");
    expect(await prisma.btgtSyncTask.count({ where: { jobId: job.id, status: "PENDING" } })).toBe(0);
    expect((await runSyncBatch({ source: new FakeSource(), now: NOW })).status).toBe("IDLE");
  });

  it("schedules connected accounts by default, respecting an explicit admin pause", async () => {
    await prisma.btgtConnection.create({ data: { id: "default", status: "CONNECTED" } });
    expect(await scheduledBtgtSync(NOW, { dryRun: true })).toEqual({ wouldCreate: { from: "2026-12-21", to: "2026-12-23" } });
    await prisma.systemSetting.create({ data: { key: "btgt.autoEnabled", value: "false" } });
    expect(await scheduledBtgtSync(NOW, { dryRun: true })).toMatchObject({ wouldRunBatch: false });
  });

  it("холбогдоогүй үед жинхэнэ клиент ажиллахгүй", async () => {
    await createSyncJob({ from: "2026-12-20", to: "2026-12-20", now: NOW });
    const r = await runSyncBatch({ now: NOW });
    expect(r.status).toBe("STOPPED");
    expect(r.requests).toBe(0);
  });

  it("суваг: харилцагчийн суваг ХТ-ийн сувгаас давамгайлна; түүхэн хуваарилалт", async () => {
    await createSyncJob({ from: "2026-12-20", to: "2026-12-21", now: NOW });
    await drain(new FakeSource());
    const zone = await prisma.btgtSalesChannel.findUniqueOrThrow({ where: { code: "ZONE" } });
    const chain = await prisma.btgtSalesChannel.findUniqueOrThrow({ where: { code: "CHAIN" } });
    const rep = await prisma.btgtEmployee.findFirstOrThrow({ where: { name: "Тест ХТ" } });
    const chainCustomer = await prisma.btgtCustomer.findFirstOrThrow({ where: { code: "C-002" } });
    await prisma.btgtEmployeeAssignment.create({ data: { btgtEmployeeId: rep.id, channelId: zone.id, startDate: "2026-01-01" } });
    await prisma.btgtCustomerAssignment.create({ data: { customerId: chainCustomer.id, channelId: chain.id, startDate: "2026-12-01" } });
    // an assignment that ended before the order date must not apply
    await prisma.btgtCustomerAssignment.create({ data: { customerId: chainCustomer.id, channelId: zone.id, startDate: "2026-01-01", endDate: "2026-11-30" } });
    await reclassifyOrders();
    const o1 = await prisma.btgtOrder.findUniqueOrThrow({ where: { externalId: "900001" } });
    const o2 = await prisma.btgtOrder.findUniqueOrThrow({ where: { externalId: "900002" } });
    expect(o1).toMatchObject({ customerChannelId: null, repChannelId: zone.id });
    expect(o2).toMatchObject({ customerChannelId: chain.id, repChannelId: zone.id });
  });
});
