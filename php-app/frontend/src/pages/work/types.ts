// Shapes returned by the work API (dates revived to Date by useApi).
export type Person = { fullName: string; firstName: string | null; lastName: string | null };
export type Assignment = { id: string; status: string; dueAt: Date | null; createdAt: Date; task: { id: string; title: string; status: string; creator: Person } };
export type ManagedTask = {
  id: string;
  title: string;
  status: string;
  deadline: Date | null;
  createdAt: Date;
  assignees: { id: string; employeeId: string; status: string; dueAt: Date | null; reviewStatus: string | null; employee: Person & { id: string } }[];
};
export type RequestView = {
  id: string;
  type: string;
  body: string;
  status: string;
  requestedDueAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
  requester: Person & { position: string | null };
  recipient: Person;
  task: { id: string; title: string } | null;
  assignee: { dueAt: Date | null } | null;
};
export type PickerPerson = { id: string; name: string; phone?: string | null; department: string | null; departmentId: string | null; position: string | null };
