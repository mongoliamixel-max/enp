// Open-redirect protection for notification deep links and login return
// paths, and the /n/<id> route (ownership, read/click, never a business action).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/server/db";
import { safeAppPath, safeNext, linkFor } from "@/lib/notify-links";
import { org, resetDb } from "./helpers";

const user = { current: null as null | { id: string } };
vi.mock("@/server/auth", () => ({ requireUser: async () => user.current }));

describe("safeAppPath / safeNext (open redirect)", () => {
  it("зөвхөн апп доторх мэдэгдэж буй замууд", () => {
    for (const ok of ["/", "/tasks", "/tasks/abc-123", "/requests?tab=inbox", "/notifications", "/account/password", "/management/notifications"]) {
      expect(safeAppPath(ok), ok).toBe(ok);
    }
    for (const bad of [
      "https://evil.example.com",
      "//evil.example.com",
      "/\\evil.example.com",
      "/%2F%2Fevil.example.com",
      "/%5cevil",
      "javascript:alert(1)",
      "/tasks/../../etc",
      "/unknown",
      "/tasks?next=https://evil.example.com",
      "/tasks\n/x",
      "/tasks\u0000",
      "",
      null,
      undefined,
    ]) {
      expect(safeAppPath(bad as string), String(bad)).toBeNull();
    }
    expect(safeNext("https://evil.example.com")).toBe("/");
    expect(safeNext("/tasks/abc")).toBe("/tasks/abc");
  });

  it("үйл явдлын анхдагч холбоос бодит хуудас руу", () => {
    expect(linkFor("TASK_ASSIGNED", "TASK", "abc")).toBe("/tasks/abc");
    expect(linkFor("REQUEST_NEW", "REQUEST", "r1")).toBe("/requests?tab=inbox");
    expect(linkFor("REQUEST_APPROVED", "REQUEST", "r1")).toBe("/requests?tab=mine");
    expect(linkFor("TASK_ASSIGNED", "TASK", "../x")).toBe("/tasks");
    expect(linkFor("MANUAL")).toBe("/notifications");
  });
});

describe("/n/<id> deep link", () => {
  beforeEach(resetDb);

  async function open(id: string) {
    const { GET } = await import("@/app/n/[id]/route");
    const res = await GET(new NextRequest(`https://app.example.mn/n/${id}`), { params: Promise.resolve({ id }) });
    return { status: res.status, location: res.headers.get("location"), cache: res.headers.get("cache-control") };
  }

  it("эзэмшигч нээхэд уншсан/дарсан болж, зөвхөн зөвшөөрөгдсөн зам руу шилжинэ", async () => {
    const o = await org();
    const item = await prisma.inboxNotification.create({ data: { id: crypto.randomUUID(), employeeId: o.e1.id, title: "t", body: "b", link: "/tasks/abc", category: "GENERAL_ANNOUNCEMENT", source: "MANUAL", dedupeKey: "k1" } });
    user.current = { id: o.e1.id };
    const r = await open(item.id);
    expect(r.status).toBe(303);
    expect(r.location).toBe("https://app.example.mn/tasks/abc");
    expect(r.cache).toContain("no-store");
    const after = await prisma.inboxNotification.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.readAt && after.clickedAt).toBeTruthy();
  });

  it("өөр хүний мэдэгдэл, буруу id → ерөнхий жагсаалт, юу ч өөрчлөгдөхгүй", async () => {
    const o = await org();
    const item = await prisma.inboxNotification.create({ data: { id: crypto.randomUUID(), employeeId: o.e1.id, title: "t", body: "b", link: "/tasks/abc", category: "GENERAL_ANNOUNCEMENT", source: "MANUAL", dedupeKey: "k2" } });
    user.current = { id: o.e2.id };
    expect((await open(item.id)).location).toBe("https://app.example.mn/notifications?missing=1");
    expect((await prisma.inboxNotification.findUniqueOrThrow({ where: { id: item.id } })).readAt).toBeNull();
    expect((await open("../../etc")).location).toBe("https://app.example.mn/notifications?missing=1");
  });

  it("хадгалагдсан холбоос гадны хаяг байвал (хуучин өгөгдөл) жагсаалт руу", async () => {
    const o = await org();
    const item = await prisma.inboxNotification.create({ data: { id: crypto.randomUUID(), employeeId: o.e1.id, title: "t", body: "b", link: "https://evil.example.com", category: "GENERAL_ANNOUNCEMENT", source: "MANUAL", dedupeKey: "k3" } });
    user.current = { id: o.e1.id };
    expect((await open(item.id)).location).toBe("https://app.example.mn/notifications");
  });
});
