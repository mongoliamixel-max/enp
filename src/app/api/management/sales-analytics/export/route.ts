// Excel download for the sales analytics module. Server-side authorisation
// (btgt.export), per-user rate limit, audit record. Read-only (GET).
import { NextResponse, type NextRequest } from "next/server";
import { audit } from "@/server/audit";
import { rateLimit } from "@/server/rate-limit";
import { getSetting } from "@/server/settings";
import { routeActor } from "@/server/btgt/permissions";
import { parseFilters } from "@/server/btgt/analytics";
import { EXPORT_TYPES, exportStream, isExportType } from "@/server/btgt/export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const actor = await routeActor("btgt.export");
  if (actor === null) return NextResponse.json({ message: "Нэвтэрнэ үү." }, { status: 401 });
  if (actor === "denied") return NextResponse.json({ message: "Хуудас олдсонгүй." }, { status: 404 });
  if (!rateLimit(`btgt-export:${actor.id}`, 10, 60_000)) return NextResponse.json({ message: "Хэт олон татаж авалт. Түр хүлээнэ үү." }, { status: 429 });

  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const type = sp.type ?? "";
  if (!isExportType(type)) return NextResponse.json({ message: "Тайлангийн төрөл буруу." }, { status: 400 });
  const filters = parseFilters(sp, await getSetting("btgt.classificationMode"));
  const measure = sp.measure === "amount" ? "amount" : "qty";
  await audit(actor.id, "BTGT_EXPORT", "REPORT", type, { from: filters.from, to: filters.to, mode: filters.mode, measure: type === "matrix" ? measure : undefined });

  const stream = await exportStream(type, filters, { measure });
  const name = `${EXPORT_TYPES[type]} ${filters.from}_${filters.to}.xlsx`;
  return new Response(stream, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="sales-${type}.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
