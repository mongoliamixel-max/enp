import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { assignableEmployees, managedEmployeeIds } from "@/server/access";
import { cancelTask, changeMyStatus, createTask, isOverdue, reviewAssignment, taskForViewer, updateTask, myAssignments, tasksCreatedBy } from "@/server/tasks";
import { queueDeadlineReminders } from "@/server/scheduler";
import { org, resetDb, mkEmp, actorOf } from "./helpers";

beforeEach(resetDb);

const inHours = (h: number) => new Date(Date.now() + h * 3600_000);

describe("Эрх ба хэлтсийн хамрах хүрээ", () => {
  it("менежер зөвхөн өөрийн хэлтэс, шууд харьяа ажилтанд даалгавар өгнө", async () => {
    const o = await org();
    const scope = await managedEmployeeIds(o.mgr);
    expect(scope.has(o.e1.id)).toBe(true);
    expect(scope.has(o.mgr.id)).toBe(true);
    expect(scope.has(o.out.id)).toBe(false);
    await expect(createTask(o.mgr, { title: "Тайлан", deadline: null, assigneeIds: [o.out.id] })).rejects.toThrow(/эрх/);
    // direct report outside the department is in scope
    await prisma.employee.update({ where: { id: o.out.id }, data: { managerId: o.mgr.id } });
    expect((await assignableEmployees(o.mgr)).some((e) => e.id === o.out.id)).toBe(true);
  });

  it("энгийн ажилтан даалгавар үүсгэж чадахгүй", async () => {
    const o = await org();
    await expect(createTask(o.e1, { title: "Тайлан", deadline: null, assigneeIds: [o.e2.id] })).rejects.toThrow();
    expect(await assignableEmployees(o.e1)).toEqual([]);
  });

  it("идэвхгүй ажилтан хамрах хүрээнд орохгүй", async () => {
    const o = await org();
    await prisma.employee.update({ where: { id: o.e2.id }, data: { isActive: false } });
    expect((await managedEmployeeIds(o.mgr)).has(o.e2.id)).toBe(false);
  });
});

describe("Даалгавар үүсгэх, оноох", () => {
  it("олон ажилтанд оноож, мэдэгдлийг нэг транзакцид дараалалд оруулна", async () => {
    const o = await org();
    const t = await createTask(o.mgr, { title: "  Сарын   тайлан ", description: "Excel", deadline: inHours(48), assigneeIds: [o.e1.id, o.e2.id, o.e1.id] });
    expect(t.title).toBe("Сарын тайлан");
    const rows = await prisma.taskAssignee.findMany({ where: { taskId: t.id } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === "NEW" && r.dueAt?.getTime() === t.deadline?.getTime())).toBe(true);
    const notes = await prisma.notification.findMany({ where: { eventType: "TASK_ASSIGNED" } });
    expect(notes.map((n) => n.employeeId).sort()).toEqual([o.e1.id, o.e2.id].sort());
    expect(notes[0].title).toBe("Шинэ ажлын даалгавар");
    expect(notes[0].body).toBe("Танд шинэ ажлын даалгавар оноолоо. Mixel To-Do апп руу орж ажлаа шалгана уу.");
    expect(notes[0].body).not.toContain("Сарын тайлан"); // nothing confidential on the lock screen
    expect(await prisma.taskEvent.count({ where: { taskId: t.id, action: "CREATED" } })).toBe(1);
  });

  it("буруу оролтыг серверт шалгана", async () => {
    const o = await org();
    await expect(createTask(o.mgr, { title: "", deadline: null, assigneeIds: [o.e1.id] })).rejects.toThrow(/нэр/);
    await expect(createTask(o.mgr, { title: "Тайлан", deadline: null, assigneeIds: [] })).rejects.toThrow(/ажилтныг/);
    await expect(createTask(o.mgr, { title: "Тайлан", deadline: inHours(-5), assigneeIds: [o.e1.id] })).rejects.toThrow(/өнгөрсөн/);
    await expect(createTask(o.mgr, { title: "x".repeat(200), deadline: null, assigneeIds: [o.e1.id] })).rejects.toThrow();
  });
});

describe("Төлөвийн шилжилт", () => {
  it("Шинэ → Хүлээн авсан → Хийж байна → Дуусгасан; менежерт хянах мэдэгдэл", async () => {
    const o = await org();
    const t = await createTask(o.mgr, { title: "Тайлан", deadline: inHours(30), assigneeIds: [o.e1.id] });
    const row = await prisma.taskAssignee.findFirstOrThrow({ where: { taskId: t.id } });
    await changeMyStatus(o.e1, row.id, "ACCEPTED", null);
    await changeMyStatus(o.e1, row.id, "IN_PROGRESS", null);
    await changeMyStatus(o.e1, row.id, "DONE", "Илгээсэн");
    const done = await prisma.taskAssignee.findUniqueOrThrow({ where: { id: row.id } });
    expect(done).toMatchObject({ status: "DONE", completionNote: "Илгээсэн" });
    expect(done.acceptedAt && done.startedAt && done.completedAt).toBeTruthy();
    expect(await prisma.notification.count({ where: { eventType: "TASK_REVIEW", employeeId: o.mgr.id } })).toBe(1);
    expect((await tasksCreatedBy(o.mgr, "review")).map((x) => x.id)).toEqual([t.id]);
  });

  it("зөвшөөрөгдөөгүй шилжилт, давтан дарахыг хүлээж авахгүй", async () => {
    const o = await org();
    const t = await createTask(o.mgr, { title: "Тайлан", deadline: null, assigneeIds: [o.e1.id] });
    const row = await prisma.taskAssignee.findFirstOrThrow({ where: { taskId: t.id } });
    await expect(changeMyStatus(o.e1, row.id, "DONE", null)).rejects.toThrow(); // NEW -> DONE not allowed
    await expect(changeMyStatus(o.e1, row.id, "CANCELLED", null)).rejects.toThrow();
    await expect(changeMyStatus(o.e1, row.id, "BOGUS", null)).rejects.toThrow();
    await changeMyStatus(o.e1, row.id, "ACCEPTED", null);
    await expect(changeMyStatus(o.e1, row.id, "ACCEPTED", null)).rejects.toThrow();
  });

  it("IDOR: өөр ажилтны даалгаврыг өөрчлөх, харах боломжгүй", async () => {
    const o = await org();
    const t = await createTask(o.mgr, { title: "Нууц ажил", deadline: null, assigneeIds: [o.e1.id] });
    const row = await prisma.taskAssignee.findFirstOrThrow({ where: { taskId: t.id } });
    await expect(changeMyStatus(o.e2, row.id, "ACCEPTED", null)).rejects.toThrow(/олдсонгүй/);
    expect(await taskForViewer(o.e2, t.id)).toBeNull();
    expect(await taskForViewer(o.out, t.id)).toBeNull();
    expect((await taskForViewer(o.e1, t.id))?.mine?.id).toBe(row.id);
    expect((await taskForViewer(o.mgr, t.id))?.canManage).toBe(true);
    // another manager without scope cannot manage it
    const other = await actorOf((await mkEmp("Өөр менежер", { roles: ["MANAGER"], departmentId: o.fin.id, scope: [o.fin.id] })).id);
    expect(await taskForViewer(other, t.id)).toBeNull();
    await expect(cancelTask(other, t.id, null)).rejects.toThrow();
  });

  it("менежер хянаж хүлээн авах эсвэл дахин хийлгэх; давхар хянахгүй", async () => {
    const o = await org();
    const t = await createTask(o.mgr, { title: "Тайлан", deadline: null, assigneeIds: [o.e1.id] });
    const row = await prisma.taskAssignee.findFirstOrThrow({ where: { taskId: t.id } });
    await changeMyStatus(o.e1, row.id, "IN_PROGRESS", null);
    await changeMyStatus(o.e1, row.id, "DONE", null);
    await expect(reviewAssignment(o.e1, row.id, "APPROVE", null)).rejects.toThrow();
    await reviewAssignment(o.mgr, row.id, "RETURN", "Хүснэгт дутуу");
    expect((await prisma.taskAssignee.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("IN_PROGRESS");
    expect(await prisma.notification.count({ where: { eventType: "TASK_RETURNED", employeeId: o.e1.id } })).toBe(1);
    await changeMyStatus(o.e1, row.id, "DONE", null);
    await reviewAssignment(o.mgr, row.id, "APPROVE", null);
    await expect(reviewAssignment(o.mgr, row.id, "APPROVE", null)).rejects.toThrow(/аль хэдийн/);
  });

  it("засах, ажилтан нэмэх/хасах, цуцлах — мэдэгдэлтэй, түүх хадгалагдана", async () => {
    const o = await org();
    const t = await createTask(o.mgr, { title: "Тайлан", deadline: inHours(30), assigneeIds: [o.e1.id] });
    await updateTask(o.mgr, t.id, { title: "Тайлан v2", deadline: inHours(50), assigneeIds: [o.e2.id] });
    const rows = await prisma.taskAssignee.findMany({ where: { taskId: t.id } });
    expect(rows.find((r) => r.employeeId === o.e1.id)?.status).toBe("CANCELLED");
    expect(rows.find((r) => r.employeeId === o.e2.id)?.status).toBe("NEW");
    expect(await prisma.notification.count({ where: { eventType: "TASK_CANCELLED", employeeId: o.e1.id } })).toBe(1);
    await cancelTask(o.mgr, t.id, "Шаардлагагүй болсон");
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("CANCELLED");
    expect(await prisma.notification.count({ where: { eventType: "TASK_CANCELLED", employeeId: o.e2.id } })).toBe(1);
    await expect(cancelTask(o.mgr, t.id, null)).rejects.toThrow();
    const row = rows.find((r) => r.employeeId === o.e2.id)!;
    await expect(changeMyStatus(o.e2, row.id, "ACCEPTED", null)).rejects.toThrow(/цуцлагдсан/);
    expect(await prisma.taskEvent.count({ where: { taskId: t.id } })).toBeGreaterThanOrEqual(4);
  });
});

describe("Хугацаа хэтрэлт ба сануулга", () => {
  it("хугацаа хэтэрсэн нь тооцоолсон нөхцөл; сануулга нэг л удаа", async () => {
    const o = await org();
    expect(isOverdue({ status: "IN_PROGRESS", dueAt: inHours(-1) })).toBe(true);
    expect(isOverdue({ status: "DONE", dueAt: inHours(-1) })).toBe(false);
    expect(isOverdue({ status: "NEW", dueAt: null })).toBe(false);

    const t = await createTask(o.mgr, { title: "Тайлан", deadline: inHours(30), assigneeIds: [o.e1.id] });
    const row = await prisma.taskAssignee.findFirstOrThrow({ where: { taskId: t.id } });
    // assigned 2 days ago, due in 3 hours -> one "due soon"
    await prisma.taskAssignee.update({ where: { id: row.id }, data: { createdAt: inHours(-48), dueAt: inHours(3) } });
    expect(await queueDeadlineReminders()).toBe(1);
    expect(await queueDeadlineReminders()).toBe(0);
    // now overdue -> one "overdue"
    await prisma.taskAssignee.update({ where: { id: row.id }, data: { dueAt: inHours(-1) } });
    expect(await queueDeadlineReminders()).toBe(1);
    expect(await queueDeadlineReminders()).toBe(0);
    expect((await myAssignments(o.e1.id, "open"))[0].id).toBe(row.id);
  });

  it("шинээр оноосон ажилд шууд 'хугацаа дуусах гэж байна' сануулга явуулахгүй", async () => {
    const o = await org();
    await createTask(o.mgr, { title: "Яаралтай", deadline: inHours(2), assigneeIds: [o.e1.id] });
    expect(await queueDeadlineReminders()).toBe(0);
  });
});
