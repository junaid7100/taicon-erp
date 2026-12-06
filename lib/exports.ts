// Exports helper (Chunk 0) — PDF / Excel / CSV from the start (spec §15).
// Wired in now with one working endpoint (audit-trail export); later chunks
// call the same helpers for registers, payroll slips and P&L reports.
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

export type ExportFormat = "csv" | "xlsx" | "pdf";

export const EXPORT_FORMATS: ExportFormat[] = ["csv", "xlsx", "pdf"];

export function toCSV(rows: Record<string, unknown>[], columns: string[]): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = columns.map(esc).join(",");
  const body = rows.map((r) => columns.map((c) => esc(r[c])).join(",")).join("\n");
  return head + "\n" + body;
}

export async function toExcel(
  rows: Record<string, unknown>[],
  columns: string[],
  sheetName: string
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  ws.columns = columns.map((c) => ({ header: c, key: c, width: 22 }));
  ws.getRow(1).font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toPDF(title: string, rows: Record<string, unknown>[], columns: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.fontSize(16).text(title, { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(9);
    doc.text(columns.join("  |  "));
    doc.moveDown(0.25);
    for (const r of rows) {
      doc.text(columns.map((c) => String(r[c] ?? "")).join("  |  "));
    }
    doc.end();
  });
}

export function exportContentType(format: ExportFormat): string {
  return format === "csv"
    ? "text/csv"
    : format === "xlsx"
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : "application/pdf";
}
