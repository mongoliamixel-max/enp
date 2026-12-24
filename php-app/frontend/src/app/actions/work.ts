// Same exports as the old src/app/actions/work.ts (tasks and requests).
import type { ActionState } from "@/lib/action-state";
import { action, callAction, formToJson } from "@/api/action";

export const createTaskAction = action("/api/tasks");
export const updateTaskAction = (taskId: string, _: ActionState, fd: FormData) => callAction(`/api/tasks/${encodeURIComponent(taskId)}`, formToJson(fd));
export const cancelTaskAction = (taskId: string, _: ActionState, fd: FormData) => callAction(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, formToJson(fd));
export const changeStatusAction = (assigneeId: string, _: ActionState, fd: FormData) => callAction(`/api/assignments/${encodeURIComponent(assigneeId)}/status`, formToJson(fd));
export const reviewAction = (assigneeId: string, _: ActionState, fd: FormData) => callAction(`/api/assignments/${encodeURIComponent(assigneeId)}/review`, formToJson(fd));
export const createRequestAction = action("/api/requests");
export const decideRequestAction = (requestId: string, _: ActionState, fd: FormData) => callAction(`/api/requests/${encodeURIComponent(requestId)}/decide`, formToJson(fd));
export const cancelRequestAction = (requestId: string, _: ActionState) => callAction(`/api/requests/${encodeURIComponent(requestId)}/cancel`, {});
