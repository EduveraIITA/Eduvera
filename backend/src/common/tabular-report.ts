import PDFDocument from "pdfkit";
import { BadRequestException } from "@nestjs/common";
import { resolve } from "node:path";

export type ReportCell = string | number | null;
export interface TabularReport {
  title: string;
  subtitle: string;
  columns: Array<{ label: string; width: number }>;
  rows: ReportCell[][];
  note?: string;
}

export function reportCsv(report: TabularReport) {
  const cell = (value: ReportCell) => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[\s]*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return [report.columns.map(column => column.label), ...report.rows].map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** Printable table backed by the same rows as the authorized JSON/CSV read. */
export function reportPdf(report: TabularReport) {
  return reportPdfPacket([report]);
}
export async function reportPdfPacket(reports: TabularReport[]) {
  if (!reports.length || reports.length > 400 || reports.reduce((sum, report) => sum + report.rows.length, 0) > 2000)
    throw new BadRequestException("Choose a smaller printable report packet.");
  let report = reports[0]!;
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 34,
    info: { Title: report.title, Author: "ThatCampus" } });
  const chunks: Buffer[] = [];
  const output = new Promise<Buffer>((accept, reject) => {
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("end", () => accept(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.font(resolve(process.cwd(), "assets/receipt/DejaVuSans.ttf"));
  const left = 34, right = doc.page.width - 34, bottom = doc.page.height - 38;
  let widths: number[] = [];
  const selectWidths = () => {
    const factor = (right - left) / report.columns.reduce((sum, column) => sum + column.width, 0);
    widths = report.columns.map(column => column.width * factor);
  };
  let y = 34;
  const header = () => {
    doc.fontSize(19).fillColor("#172b4d").text(report.title, left, y, { width: right - left });
    y = doc.y + 5;
    doc.fontSize(10).fillColor("#52647a").text(report.subtitle, left, y, { width: right - left });
    y = doc.y + 14;
    doc.rect(left, y, right - left, 28).fill("#eaf0f5");
    let x = left;
    for (const [index, column] of report.columns.entries()) {
      doc.fontSize(9).fillColor("#172b4d").text(column.label, x + 5, y + 7, { width: widths[index]! - 10 });
      x += widths[index]!;
    }
    y += 28;
  };
  for (const [reportIndex, item] of reports.entries()) {
    report = item;
    if (reportIndex > 0) { doc.addPage(); y = 34; }
    selectWidths();
    header();
    for (const [index, row] of report.rows.entries()) {
      doc.fontSize(9);
      const height = Math.max(25, ...row.map((value, i) => doc.heightOfString(String(value ?? ""), { width: widths[i]! - 10 }) + 12));
      if (y + height > bottom) { doc.addPage(); y = 34; header(); }
      if (index % 2 === 1) doc.rect(left, y, right - left, height).fill("#f5f7fa");
      let x = left;
      for (const [i, value] of row.entries()) {
        doc.fillColor("#172b4d").text(String(value ?? ""), x + 5, y + 6, { width: widths[i]! - 10 });
        x += widths[i]!;
      }
      doc.moveTo(left, y + height).lineTo(right, y + height).strokeColor("#dbe4ee").stroke();
      y += height;
    }
    if (report.note) {
      doc.fontSize(9);
      if (y + doc.heightOfString(report.note, { width: right - left }) + 16 > bottom) { doc.addPage(); y = 34; }
      doc.fillColor("#52647a").text(report.note, left, y + 10, { width: right - left });
    }
  }
  doc.end();
  return output;
}
