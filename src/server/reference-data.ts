import { prisma } from "@/server/db";
import { ROLES, ROLE_LABELS } from "@/lib/constants";

/** Default automation rules — identical to the rows in the baseline migration / database.sql. ALL DISABLED. */
export const DEFAULT_RULES = [
  {
    key: "ATTENDANCE_CHECK_IN",
    firstTime: "09:05",
    secondTime: "09:20",
    weekdays: "1,2,3,4,5",
    title1: "Цаг бүртгэлийн сануулга",
    body1: "Таны ирсэн цаг бүртгэгдээгүй байна. Timely апп дээр цагаа шалгана уу.",
    title2: "Цаг бүртгэлийн давтан сануулга",
    body2: "Таны ирсэн цаг бүртгэгдээгүй хэвээр байна. Цагийн бүртгэлээ шалгана уу.",
  },
  {
    key: "ATTENDANCE_CHECK_OUT",
    firstTime: "18:10",
    secondTime: "18:30",
    weekdays: "1,2,3,4,5",
    title1: "Цаг бүртгэлийн сануулга",
    body1: "Таны явсан цаг бүртгэгдээгүй байна. Timely апп дээр цагаа шалгана уу.",
    title2: "Цаг бүртгэлийн давтан сануулга",
    body2: "Таны явсан цаг бүртгэгдээгүй хэвээр байна. Цагийн бүртгэлээ шалгана уу.",
  },
  {
    key: "TIMELY_REQUEST_NEW",
    firstTime: null,
    secondTime: null,
    weekdays: "0,1,2,3,4,5,6",
    title1: "Шинэ хүсэлт ирлээ",
    body1: "Танд шийдвэрлэх шинэ хүсэлт Timely-д ирлээ. Timely апп-аа шалгана уу.",
    title2: null,
    body2: null,
  },
] as const;

/** Default BTGT sales channels — identical to the rows in the BTGT migration. */
export const DEFAULT_SALES_CHANNELS = [
  { id: "btgt-channel-zone", code: "ZONE", name: "Бүс", sortOrder: 10, isSystem: false },
  { id: "btgt-channel-chain", code: "CHAIN", name: "Сүлжээ", sortOrder: 20, isSystem: false },
  { id: "btgt-channel-market", code: "MARKET", name: "Зах", sortOrder: 30, isSystem: false },
  { id: "btgt-channel-unclassified", code: "UNCLASSIFIED", name: "Ангилаагүй", sortOrder: 999, isSystem: true },
] as const;

/** Idempotent: makes sure roles and (disabled) automation rules exist. Never overwrites other data. */
export async function ensureReferenceData() {
  for (const code of ROLES) {
    await prisma.role.upsert({ where: { code }, create: { code, name: ROLE_LABELS[code] }, update: { name: ROLE_LABELS[code] } });
  }
  await prisma.automationRule.createMany({
    data: DEFAULT_RULES.map((r) => ({ ...r, enabled: false, scope: "ALL", departmentIds: "[]", employeeIds: "[]" })),
    skipDuplicates: true,
  });
  // Only missing channels are added (an administrator may have renamed one: matched by code and id).
  const existing = await prisma.btgtSalesChannel.findMany({ select: { id: true, code: true } });
  const missing = DEFAULT_SALES_CHANNELS.filter((c) => !existing.some((e) => e.code === c.code || e.id === c.id));
  if (missing.length) await prisma.btgtSalesChannel.createMany({ data: [...missing], skipDuplicates: true });
}
