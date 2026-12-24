import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { REQUEST_STATUS_LABELS, STATUS_LABELS, isAssigneeStatus } from "@/lib/constants";

const VARIANT: Record<string, BadgeVariant> = { NEW: "primary", ACCEPTED: "default", IN_PROGRESS: "warning", DONE: "success", CANCELLED: "outline" };

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={VARIANT[status] ?? "default"}>{isAssigneeStatus(status) ? STATUS_LABELS[status] : status}</Badge>;
}

const REQ_VARIANT: Record<string, BadgeVariant> = { PENDING: "warning", APPROVED: "success", REJECTED: "destructive", CANCELLED: "outline" };

export function RequestStatusBadge({ status }: { status: string }) {
  return <Badge variant={REQ_VARIANT[status] ?? "default"}>{REQUEST_STATUS_LABELS[status] ?? status}</Badge>;
}

export function OverdueBadge() {
  return <Badge variant="destructive">Хугацаа хэтэрсэн</Badge>;
}
