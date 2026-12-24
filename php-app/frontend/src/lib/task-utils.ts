// Client-safe copy of isOverdue() from src/server/tasks.ts (pure function).
import { OPEN_STATUSES } from "@/lib/constants";

export function isOverdue(row: { status: string; dueAt: Date | string | null }, now = new Date()): boolean {
  if (!row.dueAt) return false;
  const due = row.dueAt instanceof Date ? row.dueAt : new Date(row.dueAt);
  return due < now && (OPEN_STATUSES as readonly string[]).includes(row.status);
}
