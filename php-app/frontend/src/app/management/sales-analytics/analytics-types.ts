// Shapes returned by GET /api/management/sales-analytics (app/Btgt/Analytics.php).
import type { SalesFilters } from "./filters";

export type Paged<R> = { total: number; pages: number; rows: R[] };

export type Summary = {
  invoices: number;
  customers: number;
  orderAmount: number;
  deliveredAmount: number;
  returnAmount: number;
  netSales: number | null;
  products: number;
  qty: number;
  lineAmount: number;
  detailed: number;
  failed: number;
  completeness: number;
};
export type TrendRow = { key: string; invoices: number; orderAmount: number; deliveredAmount: number };
export type ChannelRow = { id: string; name: string; code?: string; invoices: number; customers: number; orderAmount: number; deliveredAmount: number; qty: number; amount: number; products: number };
export type MatrixRow = { id: string; code: string; name: string; brand: string | null; qty: number; amount: number; customers: number; byChannel: Record<string, { qty: number; amount: number }> };
export type Matrix = Paged<MatrixRow> & { channels: { id: string; name: string }[] };
export type RepRow = {
  id: string | null;
  name: string;
  channel: string | null;
  department: string | null;
  invoices: number;
  customers: number;
  orderAmount: number;
  deliveredAmount: number;
  unclassified: number;
  qty: number;
  amount: number;
  products: number;
};
export type CustomerRow = { id: string | null; name: string; code: string; address: string; invoices: number; products: number; qty: number; amount: number; lastDate: string; channel: string; source: string };
export type InvoiceRow = {
  id: string;
  invoiceNumber: string;
  orderDate: string;
  paymentMethod: string;
  status: string;
  orderAmount: number | null;
  deliveredAmount: number | null;
  returnAmount: number | null;
  invoiceAmount: number | null;
  invoiceQty: number | null;
  detailStatus: string;
  customer: string;
  customerCode: string;
  orderTaker: string;
  deliveryPerson: string;
  shipment: string;
  branch: string;
  channel: string;
  source: string;
};
export type ProductDrill = {
  product: { id: string; code: string; name: string; barcode: string | null; brand: string | null };
  byChannel: ChannelRow[];
  byRep: { id: string | null; name: string; qty: number; amount: number; customers: number }[];
  byCustomer: { id: string | null; name: string; code: string; address: string; qty: number; amount: number; invoices: number; lastDate: string }[];
  invoices: { id: string; invoiceNumber: string; orderDate: string; customer: string; qty: number; unitPrice: number; amount: number }[];
};
export type CustomerDrill = {
  customer: { id: string; code: string | null; name: string; address: string | null; assignments: { id: string; startDate: string; endDate: string | null; channel: { name: string } }[] };
  products: { id: string; code: string; name: string; qty: number; amount: number; invoices: number; lastDate: string }[];
  invoices: Paged<InvoiceRow>;
};

export type OverviewData = { unit: "day" | "month"; summary: Summary; trend: TrendRow[]; channels: ChannelRow[]; products: Matrix; customers: Paged<CustomerRow>; reps: RepRow[] };
export type ProductsData = { measure: "qty" | "amount"; drill: ProductDrill | null } | { measure: "qty" | "amount"; sort: string; page: number; matrix: Matrix };
export type CustomersData = { drill: CustomerDrill | null } | { sort: string; page: number; list: Paged<CustomerRow> };

export type FilterOptions = {
  channels: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  reps: { id: string; name: string }[];
  delivery: { id: string; name: string }[];
  branches: string[];
  payments: string[];
  statuses: string[];
  brands: string[];
};

export type PageData = {
  tab: string;
  filters: SalesFilters;
  today: string;
  lastSync: { lastSyncAt: string | null; syncedThrough: string | null; active: boolean; last: unknown };
  modes: { value: string; label: string }[];
  can: { view: boolean; sync: boolean; export: boolean; manage: boolean };
  options?: FilterOptions;
  data: unknown;
};

type Num = string | number | null;
export type InvoiceDetail = {
  order: {
    id: string;
    invoiceNumber: string | null;
    orderDate: string;
    invoiceAt: string | null;
    detailStatus: string;
    lastError: string | null;
    paymentMethod: string | null;
    status: string | null;
    orderAmount: Num;
    deliveredAmount: Num;
    returnAmount: Num;
    invoiceAmount: Num;
    customer: { id: string; code: string | null; name: string; address: string | null } | null;
    orderTaker: { name: string } | null;
    deliveryPerson: { name: string } | null;
    shipment: { externalId: string; branch: string | null; locked: boolean | null } | null;
    items: { id: string; lineNo: number; productId: string; packageSize: Num; boxQty: Num; looseQty: Num; totalQty: Num; unitPrice: Num; lineTotal: Num; product: { code: string; name: string; barcode: string | null } }[];
  };
  customerChannel: string | null;
  repChannel: string | null;
  channel: string;
  source: string;
  mode: string;
  modeLabel: string;
};
