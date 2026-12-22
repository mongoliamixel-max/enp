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

/** Idempotent: makes sure roles and (disabled) automation rules exist. Never overwrites other data. */
export async function ensureReferenceData() {
  for (const code of ROLES) {
    await prisma.role.upsert({ where: { code }, create: { code, name: ROLE_LABELS[code] }, update: { name: ROLE_LABELS[code] } });
  }
  await prisma.automationRule.createMany({
    data: DEFAULT_RULES.map((r) => ({ ...r, enabled: false, scope: "ALL", departmentIds: "[]", employeeIds: "[]" })),
    skipDuplicates: true,
  });
}
