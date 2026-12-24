// Shapes returned by the PHP management API (app/Support/Health.php etc.).
export type HealthAlert = { level: "error" | "warning"; text: string; href?: string };

export type Health = {
  mode: "mock" | "live";
  env: Record<string, unknown> & { hasKey: boolean };
  live: boolean;
  testMode: boolean;
  scopes: string[];
  missingScopes: string[];
  pausedUntil: string | Date | null;
  pauseReason: string;
  quota: { sends?: { remaining: number; limit: number } } | null;
  lastRun: { status: string; startedAt: Date | string; finishedAt: Date | string | null; summary: string | null } | null;
  lastOkRun: { startedAt: Date | string } | null;
  cronAgeMin: number | null;
  settings: Record<string, string>;
  alerts: HealthAlert[];
};
