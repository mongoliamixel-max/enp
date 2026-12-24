// Response shape of GET /api/management/btgt/sync/jobs/{id} (was JobProgress in src/server/btgt/sync.ts).
export type JobProgress = {
  id: string;
  status: string;
  stage: string;
  mode: string;
  dateFrom: string;
  dateTo: string;
  shipmentsTotal: number;
  shipmentsDone: number;
  ordersFound: number;
  ordersDone: number;
  ordersFailed: number;
  remaining: number;
  failedTasks: number;
  percent: number;
  lastError: string | null;
  updatedAt: string;
  createdAt: string;
  finishedAt: string | null;
};
