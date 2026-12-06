// The 13 Master Data lists (spec §16, live review §13.4).
export const MASTER_TYPES = [
  "OCCUPATION", "EQUIPMENT_TYPE", "EQUIPMENT_STATUS", "EXPENSE_CATEGORY",
  "DUTY_TYPE", "DOCUMENT_TYPE", "INVENTORY_CATEGORY", "STRUCTURE_TYPE",
  "WORK_COMPONENT", "UNIT", "PAYMENT_METHOD", "DEDUCTION_TYPE", "GA_CATEGORY",
] as const;

export type MasterListType = (typeof MASTER_TYPES)[number];

export const MASTER_TYPE_LABELS: Record<MasterListType, string> = {
  OCCUPATION: "Occupations",
  EQUIPMENT_TYPE: "Equipment types",
  EQUIPMENT_STATUS: "Equipment statuses",
  EXPENSE_CATEGORY: "Expense categories",
  DUTY_TYPE: "Duty types",
  DOCUMENT_TYPE: "Document types",
  INVENTORY_CATEGORY: "Inventory categories",
  STRUCTURE_TYPE: "Structure types",
  WORK_COMPONENT: "Work components",
  UNIT: "Units",
  PAYMENT_METHOD: "Payment methods",
  DEDUCTION_TYPE: "Deduction types",
  GA_CATEGORY: "G&A categories",
};
