"use server";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { guardMutation, requireUser } from "@/server/auth";
import { cancelTask, changeMyStatus, createTask, reviewAssignment, updateTask, DomainError } from "@/server/tasks";
import { cancelRequest, createRequest, decideRequest } from "@/server/requests";
import { parseInputDateTime } from "@/lib/format";
import { STATUS_LABELS, isAssigneeStatus } from "@/lib/constants";
import { run, str } from "@/app/actions/run";

function taskInput(fd: FormData) {
  const deadlineRaw = str(fd, "deadline");
  const deadline = deadlineRaw ? parseInputDateTime(deadlineRaw) : null;
  if (deadlineRaw && !deadline) throw new DomainError("Дуусах хугацаа буруу байна.");
  return { title: str(fd, "title"), description: str(fd, "description"), deadline, assigneeIds: fd.getAll("assignees").map(String) };
}

export async function createTaskAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  let id = "";
  const res = await run(async () => {
    guardMutation(user);
    id = (await createTask(user, taskInput(fd))).id;
  });
  if (res?.ok) redirect(`/tasks/${id}?ok=task_created`);
  return res;
}

export async function updateTaskAction(taskId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const res = await run(async () => {
    guardMutation(user);
    await updateTask(user, taskId, taskInput(fd));
  });
  if (res?.ok) redirect(`/tasks/${taskId}?ok=task_updated`);
  return res;
}

export async function cancelTaskAction(taskId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    guardMutation(user);
    await cancelTask(user, taskId, str(fd, "reason"));
    return "Даалгаврыг цуцаллаа.";
  });
}

export async function changeStatusAction(assigneeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    guardMutation(user);
    const to = str(fd, "to");
    await changeMyStatus(user, assigneeId, to, str(fd, "note"));
    return isAssigneeStatus(to) ? `Төлөв: ${STATUS_LABELS[to]}` : "Хадгаллаа.";
  });
}

export async function reviewAction(assigneeId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    guardMutation(user);
    const decision = str(fd, "decision") === "RETURN" ? "RETURN" : "APPROVE";
    await reviewAssignment(user, assigneeId, decision, str(fd, "note"));
    return decision === "APPROVE" ? "Ажлыг хүлээн зөвшөөрлөө." : "Ажлыг дахин хийлгэхээр буцаалаа.";
  });
}

export async function createRequestAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const res = await run(async () => {
    guardMutation(user);
    const dueRaw = str(fd, "requestedDueAt");
    const requestedDueAt = dueRaw ? parseInputDateTime(dueRaw) : null;
    if (dueRaw && !requestedDueAt) throw new DomainError("Шинэ хугацаа буруу байна.");
    await createRequest(user, { type: str(fd, "type"), assigneeId: str(fd, "assigneeId") || null, body: str(fd, "body"), requestedDueAt });
  });
  if (res?.ok) redirect("/requests?tab=mine&ok=request_created");
  return res;
}

export async function decideRequestAction(requestId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    guardMutation(user);
    const decision = str(fd, "decision") === "REJECT" ? "REJECT" : "APPROVE";
    await decideRequest(user, requestId, decision, str(fd, "note"));
    return decision === "APPROVE" ? "Хүсэлтийг зөвшөөрлөө." : "Хүсэлтийг татгалзлаа.";
  });
}

export async function cancelRequestAction(requestId: string, _: ActionState): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    guardMutation(user);
    await cancelRequest(user, requestId);
    return "Хүсэлтийг цуцаллаа.";
  });
}
