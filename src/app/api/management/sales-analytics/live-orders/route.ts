import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { rateLimit } from "@/server/rate-limit";
import { routeActor } from "@/server/btgt/permissions";
import { BtgtClient, BtgtLoginError } from "@/server/btgt/client";
import { BtgtParseError } from "@/server/btgt/parse";
import { BtgtBodyTooLarge, BtgtHttpError } from "@/server/btgt/http";
import { validateRange } from "@/server/btgt/sync";

export const dynamic = "force-dynamic";
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: NextRequest) {
  const user = await routeActor("btgt.view");
  if (!user || user === "denied") return json({ message: "Хандах эрхгүй байна." }, 403);
  const from = req.nextUrl.searchParams.get("from") ?? "";
  const to = req.nextUrl.searchParams.get("to") ?? "";
  const error = validateRange(from, to);
  if (error) return json({ message: error }, 400);
  if (!rateLimit("gps-list:" + user.id, 20, 60000)) return json({ message: "Түр хүлээгээд дахин уншина уу." }, 429);
  const conn = await prisma.btgtConnection.findUnique({ where: { id: "default" }, select: { status: true } });
  if (conn?.status !== "CONNECTED") return json({ message: "Тохиргоо хэсгээс BTGT холболтоо шалгана уу." }, 409);
  try {
    const rows = await new BtgtClient().customerOrders(from, to);
    return json({ rows, from, to, at: new Date().toISOString() });
  } catch (e) {
    if (e instanceof BtgtBodyTooLarge || (e instanceof BtgtHttpError && e.status === 413)) {
      return json({ message: "GPS.mn-ийн нэг удаагийн хариу хэт том байна." }, 413);
    }
    const known = e instanceof BtgtParseError || e instanceof BtgtLoginError || e instanceof BtgtHttpError;
    return json({ message: known ? e.message : "GPS.mn-ээс жагсаалтыг уншиж чадсангүй. Холболтоо шалгана уу." }, 502);
  }
}
