// Client copies of the pure filter helpers in the old src/server/btgt/analytics.ts.
// The PHP API validates the filters (App\Btgt\Analytics::parseFilters) and returns them.
export type SalesFilters = {
  from: string;
  to: string;
  mode: string;
  departmentId: string;
  channelId: string;
  repId: string;
  deliveryId: string;
  customer: string;
  customerId: string;
  product: string;
  productCode: string;
  productId: string;
  brand: string;
  branch: string;
  payment: string;
  shipment: string;
  invoice: string;
  status: string;
};

export const FILTER_KEYS = ["from", "to", "mode", "departmentId", "channelId", "repId", "deliveryId", "customer", "customerId", "product", "productCode", "productId", "brand", "branch", "payment", "shipment", "invoice", "status"] as const;

export function filterQuery(f: SalesFilters, extra: Record<string, string | number | undefined> = {}): string {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) if (f[k]) p.set(k, String(f[k]));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") p.set(k, String(v));
  return p.toString();
}

export function activeFilterCount(f: SalesFilters): number {
  return FILTER_KEYS.filter((k) => k !== "mode" && f[k]).length;
}
