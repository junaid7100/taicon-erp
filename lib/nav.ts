// Full navigation map — the 48 links from the live Chief Admin review.
// Chief Admin sees the complete tree (spec §18). Other roles see only the
// sections their job needs; the API still enforces access server-side.
import type { Role } from "./db";

export interface NavLink {
  label: string;
  href: string;
  roles: Role[]; // roles that may see this link
  chunk: number; // 0 = built now, 1-9 = placeholder shell until its chunk
}

export interface NavGroup {
  title: string;
  links: NavLink[];
}

const ALL: Role[] = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"];

export const NAV: NavGroup[] = [
  { title: "Overview", links: [{ label: "Dashboard", href: "/dashboard", roles: ALL, chunk: 0 }] },
  {
    title: "Operations — HR",
    links: [
      { label: "Employees", href: "/hr/employees", roles: ["HR", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Attendance", href: "/hr/attendance", roles: ["HR", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/hr/attendance/monthly", roles: ["HR", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Documents", href: "/hr/documents", roles: ["HR", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Expiry timeline", href: "/hr/documents/monthly", roles: ["HR", "CHIEF_ADMIN"], chunk: 0 },
    ],
  },
  {
    title: "Operations — Equipment",
    links: [
      { label: "Register", href: "/equipment", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Attendance", href: "/equipment/attendance", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/equipment/attendance/monthly", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Timesheets", href: "/equipment/timesheets", roles: ["ADMIN", "FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/equipment/timesheets/monthly", roles: ["ADMIN", "FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Vendors", href: "/equipment/vendors", roles: ["ADMIN", "FINANCE", "CHIEF_ADMIN"], chunk: 0 },
    ],
  },
  {
    title: "Operations — Inventory",
    links: [
      { label: "Stock", href: "/inventory", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/inventory/monthly", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Items", href: "/inventory/items", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Stores", href: "/inventory/stores", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Receipts", href: "/inventory/receipts", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Issues", href: "/inventory/issues", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Returns", href: "/inventory/returns", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Adjustments", href: "/inventory/adjustments", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Employee holdings", href: "/inventory/employee-holdings", roles: ["ADMIN", "HR", "CHIEF_ADMIN"], chunk: 0 },
    ],
  },
  {
    title: "Operations — Structures",
    links: [
      { label: "Structures", href: "/structures", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Progress", href: "/structures/progress", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/structures/progress/monthly", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Claims received", href: "/structures/claims", roles: ["ADMIN", "FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/structures/claims/monthly", roles: ["ADMIN", "FINANCE", "CHIEF_ADMIN"], chunk: 0 },
    ],
  },
  {
    title: "Finance",
    links: [
      { label: "Petty cash", href: "/finance/petty-cash", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/finance/petty-cash/monthly", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Expenses", href: "/finance/expenses", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/finance/expenses/monthly", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Payroll", href: "/finance/payroll", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/finance/payroll/monthly", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Advances & deductions", href: "/finance/advances-deductions", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Company G&A", href: "/finance/g-and-a", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Budgets", href: "/finance/budgets", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Money in / out", href: "/finance/ledger", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Monthly view", href: "/finance/ledger/monthly", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
    ],
  },
  {
    title: "Organisation",
    links: [
      { label: "Companies", href: "/company", roles: ALL, chunk: 0 },
      { label: "Projects", href: "/company/projects", roles: ALL, chunk: 0 },
      { label: "Company documents", href: "/company/documents", roles: ["ADMIN", "CHIEF_ADMIN"], chunk: 0 },
    ],
  },
  {
    title: "Insight — Reports",
    links: [
      { label: "All reports", href: "/reports", roles: ALL, chunk: 0 },
      { label: "Project P&L", href: "/reports/project-pnl", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Company P&L", href: "/reports/company-pnl", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
      { label: "Consolidated", href: "/reports/consolidated", roles: ["FINANCE", "CHIEF_ADMIN"], chunk: 0 },
    ],
  },
  {
    title: "Control — Administration",
    links: [
      { label: "Approvals", href: "/administration/approvals", roles: ALL, chunk: 0 },
      { label: "Audit trail", href: "/administration/audit", roles: ALL, chunk: 0 },
      { label: "Monthly view", href: "/administration/audit/monthly", roles: ALL, chunk: 0 },
      { label: "Master data", href: "/administration/master-data", roles: ALL, chunk: 0 },
      { label: "Historical import", href: "/administration/import", roles: ["CHIEF_ADMIN"], chunk: 0 },
      { label: "Users", href: "/administration/users", roles: ["CHIEF_ADMIN"], chunk: 0 },
    ],
  },
];

export function navForRole(role: Role): NavGroup[] {
  return NAV.map((g) => ({
    title: g.title,
    links: g.links.filter((l) => l.roles.includes(role)),
  })).filter((g) => g.links.length > 0);
}

export function findNavLink(href: string): NavLink | undefined {
  for (const g of NAV) {
    const hit = g.links.find((l) => l.href === href);
    if (hit) return hit;
  }
  return undefined;
}

/** Flat list for the ⌘K command palette. */
export function allNavLinks(): { label: string; href: string; group: string }[] {
  return NAV.flatMap((g) => g.links.map((l) => ({ label: l.label, href: l.href, group: g.title })));
}
