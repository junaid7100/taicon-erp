import { getDb } from "@/lib/db";
import { requireAuth, error } from "@/lib/api";
import { EMPLOYEE_SELECT, missingRequiredDocuments, type EmployeeRow } from "@/lib/hr";
import type { ExportFormat } from "@/lib/exports";

// Employee register export — spec §15, exports from the start (CSV /
// Excel / PDF, same helpers as the audit export). Lazy import: pdfkit /
// exceljs break Next's page-data collection when loaded at module scope.
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const format = (new URL(req.url).searchParams.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const { toCSV, toExcel, toPDF, exportContentType } = await import("@/lib/exports");
  const rows = await getDb().prepare(`SELECT ${EMPLOYEE_SELECT} ORDER BY e.employee_code`).all() as unknown as EmployeeRow[];
  const columns = ["Employee ID", "Full name", "Arabic name", "Occupation", "Company", "Project", "Status", "Nationality", "Joining date", "Iqama", "Passport", "Saudi contact", "Email", "Missing documents"];
  const data = await Promise.all(rows.map(async (r) => ({
    "Employee ID": r.employee_code,
    "Full name": r.full_name,
    "Arabic name": r.arabic_name,
    Occupation: r.occupation_label,
    Company: r.company_name,
    Project: r.project_name,
    Status: r.status,
    Nationality: r.nationality,
    "Joining date": r.joining_date,
    Iqama: r.iqama_number,
    Passport: r.passport_number,
    "Saudi contact": r.saudi_contact,
    Email: r.email,
    "Missing documents": (await missingRequiredDocuments(r)).map((m) => m.label).join("; "),
  })));
  const ext = format === "xlsx" ? "xlsx" : format;
  let body: Buffer | string;
  if (format === "csv") body = toCSV(data, columns);
  else if (format === "xlsx") body = await toExcel(data, columns, "Employees");
  else body = await toPDF("TAICON ERP — Employees", data, columns);
  return new Response(body as BodyInit, {
    headers: {
      "Content-Type": exportContentType(format),
      "Content-Disposition": `attachment; filename="employees.${ext}"`,
    },
  });
}
