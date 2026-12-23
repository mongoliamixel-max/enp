// Idempotent persistence of parsed BTGT data. Re-synchronising the same
// shipment or invoice never creates duplicates: everything is keyed by the
// upstream identifier, and invoice lines are replaced inside one transaction.
import { prisma } from "@/server/db";
import { nameKey, type ParsedInvoice, type ParsedOrderRow, type ParsedShipment } from "@/server/btgt/parse";
import { reclassifyOrders } from "@/server/btgt/classify";

const cut = (s: string | null | undefined, n: number) => (s ? s.slice(0, n) : null);

export async function upsertBtgtEmployee(name: string | null | undefined): Promise<string | null> {
  const n = (name ?? "").trim();
  if (!n) return null;
  const externalKey = `name:${nameKey(n)}`;
  const row = await prisma.btgtEmployee.upsert({ where: { externalKey }, create: { externalKey, name: n.slice(0, 191) }, update: {}, select: { id: true } });
  return row.id;
}

export function customerKey(r: { customerId?: string | null; customerCode?: string | null; customerName?: string | null }): string | null {
  if (r.customerId && /^[A-Za-z0-9_-]{1,60}$/.test(r.customerId)) return `id:${r.customerId}`;
  if (r.customerCode) return `code:${r.customerCode.slice(0, 180)}`;
  if (r.customerName) return `name:${nameKey(r.customerName)}`;
  return null;
}

export async function upsertCustomer(r: ParsedOrderRow): Promise<string | null> {
  const externalKey = customerKey(r);
  if (!externalKey) return null;
  const name = (r.customerName || r.customerCode || "Нэргүй").slice(0, 255);
  const row = await prisma.btgtCustomer.upsert({
    where: { externalKey },
    create: { externalKey, externalId: cut(r.customerId, 64), code: cut(r.customerCode, 64), name },
    update: { name, ...(r.customerCode ? { code: cut(r.customerCode, 64) } : {}) },
    select: { id: true },
  });
  return row.id;
}

export async function upsertShipments(rows: ParsedShipment[]): Promise<{ id: string; externalId: string; detailPath: string | null; locked: boolean | null; detailStatus: string }[]> {
  const out = [];
  for (const s of rows) {
    const data = {
      sourceSalesId: s.sourceSalesId,
      salesperson: cut(s.salesperson, 191),
      closedAt: s.closedAt,
      shipDate: s.shipDate,
      orderAmount: s.orderAmount,
      ton: s.ton,
      boxQty: s.boxQty,
      productQty: s.productQty,
      deliveryAmount: s.deliveryAmount,
      branch: cut(s.branch, 191),
      closingEmployee: cut(s.closingEmployee, 191),
      vehicle: cut(s.vehicle, 120),
      distributor: cut(s.distributor, 191),
      driver: cut(s.driver, 191),
      locked: s.locked,
      detailPath: s.detailPath,
      links: JSON.stringify(s.links),
      lastSyncedAt: new Date(),
    };
    const row = await prisma.btgtShipment.upsert({
      where: { externalId: s.externalId },
      create: { externalId: s.externalId, ...data, detailStatus: s.detailPath ? "PENDING" : "NO_LINK" },
      update: data,
      select: { id: true, externalId: true, detailPath: true, locked: true, detailStatus: true },
    });
    out.push(row);
  }
  return out;
}

/** Save the customer orders of one shipment. Returns the orders that need their invoice fetched. */
export async function upsertShipmentOrders(shipmentId: string, rows: ParsedOrderRow[], fallbackDate: string | null) {
  const out: { id: string; viewPath: string | null; detailStatus: string }[] = [];
  for (const r of rows) {
    const [customerId, orderTakerId, deliveryPersonId] = await Promise.all([upsertCustomer(r), upsertBtgtEmployee(r.orderTaker), upsertBtgtEmployee(r.deliveryPerson)]);
    const data = {
      shipmentId,
      invoiceNumber: cut(r.invoiceNumber, 64),
      customerId,
      orderTakerId,
      deliveryPersonId,
      orderDate: r.orderDate ?? fallbackDate ?? "1970-01-01",
      paymentMethod: cut(r.paymentMethod, 64),
      status: cut(r.status, 64),
      orderAmount: r.orderAmount,
      deliveredAmount: r.deliveredAmount,
      returnAmount: r.returnAmount,
      viewPath: r.viewPath,
    };
    const row = await prisma.btgtOrder.upsert({
      where: { externalId: r.externalId },
      create: { externalId: r.externalId, ...data },
      update: data,
      select: { id: true, viewPath: true, detailStatus: true },
    });
    out.push(row);
  }
  await reclassifyOrders({ orderIds: out.map((o) => o.id) });
  return out;
}

/**
 * Store a parsed invoice: products upserted by code, the order's canonical
 * lines replaced atomically. An unchanged invoice (same content hash) is not
 * rewritten. Separate amounts (order / delivered / return / invoice) are kept.
 */
export async function saveInvoice(orderId: string, inv: ParsedInvoice): Promise<"CREATED" | "UPDATED" | "UNCHANGED"> {
  const order = await prisma.btgtOrder.findUniqueOrThrow({ where: { id: orderId }, select: { contentHash: true, detailStatus: true, deliveryPersonId: true, customerId: true } });
  if (order.detailStatus === "DONE" && order.contentHash === inv.contentHash) {
    await prisma.btgtOrder.update({ where: { id: orderId }, data: { detailFetchedAt: new Date(), lastError: null } });
    return "UNCHANGED";
  }
  const deliveryPersonId = order.deliveryPersonId ?? (await upsertBtgtEmployee(inv.deliveryPerson));
  await prisma.$transaction(async (tx) => {
    const productIds: string[] = [];
    for (const l of inv.lines) {
      const p = await tx.btgtProduct.upsert({
        where: { code: l.productCode.slice(0, 64) },
        create: { code: l.productCode.slice(0, 64), name: l.productName.slice(0, 255), packageSize: l.packageSize, barcode: l.barcode },
        update: { name: l.productName.slice(0, 255), ...(l.packageSize ? { packageSize: l.packageSize } : {}), ...(l.barcode ? { barcode: l.barcode } : {}) },
        select: { id: true },
      });
      productIds.push(p.id);
    }
    await tx.btgtOrderItem.deleteMany({ where: { orderId } });
    if (inv.lines.length) {
      await tx.btgtOrderItem.createMany({
        data: inv.lines.map((l, i) => ({
          orderId,
          lineNo: l.lineNo,
          productId: productIds[i],
          packageSize: l.packageSize,
          boxQty: l.boxQty,
          looseQty: l.looseQty,
          totalQty: l.totalQty,
          unitPrice: l.unitPrice,
          lineTotal: l.lineTotal,
        })),
      });
    }
    await tx.btgtOrder.update({
      where: { id: orderId },
      data: {
        ...(inv.invoiceNumber ? { invoiceNumber: inv.invoiceNumber.slice(0, 64) } : {}),
        ...(inv.paymentMethod ? { paymentMethod: inv.paymentMethod.slice(0, 64) } : {}),
        invoiceAt: inv.invoiceAt,
        invoiceAmount: inv.printedAmount ?? inv.totalAmount,
        invoiceQty: inv.printedQty ?? inv.totalQty,
        deliveryPersonId,
        contentHash: inv.contentHash,
        detailStatus: "DONE",
        detailFetchedAt: new Date(),
        lastError: inv.warnings.length ? inv.warnings.join("; ").slice(0, 500) : null,
      },
    });
    if (order.customerId && inv.customerAddress) {
      await tx.btgtCustomer.update({ where: { id: order.customerId }, data: { address: inv.customerAddress.slice(0, 500) } });
    }
  });
  return order.contentHash ? "UPDATED" : "CREATED";
}
