// Client-safe copies of the labels in src/server/btgt/classify.ts.
export const CLASSIFICATION_MODES = ["AUTO", "CUSTOMER", "REPRESENTATIVE"] as const;
export type ClassificationMode = (typeof CLASSIFICATION_MODES)[number];
export const MODE_LABELS: Record<ClassificationMode, string> = {
  AUTO: "Харилцагчийн суваг, үгүй бол ХТ-ийн суваг",
  CUSTOMER: "Зөвхөн харилцагчийн суваг",
  REPRESENTATIVE: "Зөвхөн худалдааны төлөөлөгчийн суваг",
};
export type ChannelSource = "CUSTOMER" | "REPRESENTATIVE" | "NONE";
export const SOURCE_LABELS: Record<ChannelSource, string> = { CUSTOMER: "Харилцагчаар", REPRESENTATIVE: "ХТ-өөр", NONE: "Ангилаагүй" };
