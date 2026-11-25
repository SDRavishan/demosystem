import PDFDocument from "pdfkit";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { ApiError } from "./errors.js";
import {
  COLUMNS,
  STATUS_LABELS,
  displayValue,
  timestampText,
} from "./report-definitions.js";
// Standard PDF Helvetica fonts use WinAnsi. No custom font files or
// network requests are required. Reject unsupported text before rendering.
const winAnsiExtras = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);
export function supportsReportText(text) {
  for (const char of String(text)) {
    const code = char.codePointAt(0);
    if ([9, 10, 13].includes(code)) continue;
    if (
      (code >= 32 && code <= 126) ||
      (code >= 160 && code <= 255) ||
      winAnsiExtras.has(code)
    )
      continue;
    return false;
  }
  return true;
}
const quantity = (row) => `${displayValue(row.quantity)} ${row.unit}`;
const material = (row) => `${row.materialCode}\n${row.materialName}`;
const status = (row) => STATUS_LABELS[row.status] ?? row.status;
const c = (label, weight, keys, value) => ({ label, weight, keys, value });
function specs(type) {
  const id = c("Record ID", 1, ["id"], (r) => r.id),
    day = c(
      type === "TRANSFERS" ? "Sent" : "Date",
      0.9,
      ["dateText"],
      (r) => r.dateText,
    ),
    loc = c("Location", 1.5, ["location"], (r) => r.location),
    mat = c("Material", 2.2, ["materialCode", "materialName"], material),
    qty = c("Quantity", 1.1, ["quantity", "unit"], quantity),
    state = c("Status", 1.05, ["status"], status);
  if (type === "STOCK")
    return [
      loc,
      mat,
      c("Quantity", 1, ["quantity"], (r) => displayValue(r.quantity)),
      c("Unit", 0.55, ["unit"], (r) => r.unit),
      c("Minimum", 1, ["minimum"], (r) => displayValue(r.minimum)),
      state,
    ];
  if (type === "TRANSACTIONS")
    return [
      id,
      day,
      loc,
      c("Type", 1.05, ["typeText"], (r) => r.typeText),
      mat,
      qty,
    ];
  if (type === "REQUESTS")
    return [
      id,
      day,
      loc,
      c("Requested By", 1.35, ["requestedByName"], (r) => r.requestedByName),
      mat,
      qty,
      c("Required By", 0.95, ["requiredDateText"], (r) => r.requiredDateText),
      state,
    ];
  if (type === "ADJUSTMENTS")
    return [
      id,
      day,
      loc,
      mat,
      c(
        "System Qty",
        1,
        ["systemQuantity"],
        (r) => `${displayValue(r.systemQuantity)} ${r.unit}`,
      ),
      c(
        "Physical Qty",
        1,
        ["physicalQuantity"],
        (r) => `${displayValue(r.physicalQuantity)} ${r.unit}`,
      ),
      c(
        "Difference",
        1,
        ["difference", "unit"],
        (r) =>
          `${r.difference > 0 ? "+" : ""}${displayValue(r.difference)} ${r.unit}`,
      ),
      state,
    ];
  return [
    id,
    day,
    c("From Location", 1.5, ["fromLocation"], (r) => r.fromLocation),
    c("To Location", 1.5, ["toLocation"], (r) => r.toLocation),
    mat,
    qty,
    state,
  ];
}
function supportedValues(value) {
  if (typeof value === "string") return supportsReportText(value);
  if (Array.isArray(value)) return value.every(supportedValues);
  if (value && typeof value === "object")
    return Object.values(value).every(supportedValues);
  return true;
}
export async function renderReportPdf(report, { signal } = {}) {
  if (!supportedValues(report))
    throw new ApiError(
      422,
      "REPORT_UNSUPPORTED_TEXT",
      "This PDF export supports English and Western Latin text. A record contains unsupported characters; use supported text before exporting.",
    );
  const doc = new PDFDocument({
    size: "A4",
    layout: "landscape",
    margins: { top: 32, bottom: 36, left: 32, right: 32 },
    bufferPages: true,
    info: {
      Title: report.title,
      Author: "Sumithra Garment",
      Subject: `Report snapshot ${report.id}`,
      CreationDate: new Date(report.generatedAt),
    },
  });
  const chunks = [];
  let bytes = 0;
  const finished = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > 20 * 1024 * 1024)
        doc.destroy(
          new ApiError(
            413,
            "REPORT_PDF_TOO_LARGE",
            "PDF exceeds the export size limit. Narrow the report filters.",
          ),
        );
      else chunks.push(chunk);
    });
    doc.once("end", () => resolve(Buffer.concat(chunks)));
    doc.once("error", reject);
  });
  // Attach a handler before synchronous layout can throw.
  void finished.catch(() => {});
  let y = 0,
    pages = 0;
  const left = 32,
    width = doc.page.width - 64,
    bottom = doc.page.height - 51;
  const columns = specs(report.type),
    weights = columns.reduce((sum, col) => sum + col.weight, 0),
    sizes = columns.map((col) => (width * col.weight) / weights);
  const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
  function font(size = 8.5, isBold = false) {
    doc.font(isBold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
  }
  function wrap(value, available, size = 8.5, isBold = false) {
    font(size, isBold);
    const lines = [];
    for (const paragraph of String(value ?? "-")
      .replace(/\r\n?/g, "\n")
      .replace(/\t/g, "  ")
      .split("\n")) {
      let line = "";
      for (const { segment } of segmenter.segment(paragraph)) {
        if (line && doc.widthOfString(line + segment) > available) {
          const space = line.lastIndexOf(" ");
          if (space > 0) {
            lines.push(line.slice(0, space));
            line = line.slice(space + 1);
            if (line && doc.widthOfString(line + segment) > available) {
              lines.push(line);
              line = segment;
            } else line += segment;
          } else {
            lines.push(line);
            line = segment;
          }
        } else line += segment;
      }
      lines.push(line);
    }
    return lines;
  }
  function put(value, x, at, w, size = 8.5, isBold = false, color = "#082332") {
    font(size, isBold);
    doc
      .fillColor(color)
      .text(String(value ?? "-"), x, at, { width: w, lineBreak: false });
  }
  function header(continuation = false) {
    if (++pages > 300)
      throw new ApiError(
        413,
        "REPORT_PDF_TOO_LARGE",
        "PDF has too many pages. Narrow the filters.",
      );
    doc.rect(0, 0, doc.page.width, 54).fill("#082332");
    put("SUMITHRA", left, 14, 180, 18, true, "#F20D24");
    put("GARMENT", left + 112, 18, 160, 13, true, "#FFFFFF");
    put(report.title, doc.page.width - 375, 18, 343, 13, true, "#FFFFFF");
    y = 70;
    if (continuation) {
      put(
        `Report ${report.id.slice(0, 8)} | ${report.total} records | Generated ${timestampText(report.generatedAt)}`,
        left,
        y,
        width,
        8,
        false,
        "#5F7399",
      );
      y += 24;
    } else {
      put(report.title, left, y, width, 20, true);
      y += 35;
      const details = [
        ...report.filterDetails,
        `Generated: ${timestampText(report.generatedAt)} (Sri Lanka)`,
        `Generated by: ${report.generatedBy}`,
        `Snapshot: ${report.id}`,
      ];
      for (const detail of details) {
        for (const line of wrap(detail, width, 8.5)) {
          put(line, left, y, width, 8.5, false, "#5F7399");
          y += 14;
        }
      }
      y += 10;
      const gap = 10,
        box = (width - gap * 3) / 4;
      report.summary.forEach(([label, value, kind], i) => {
        const x = left + i * (box + gap);
        doc.roundedRect(x, y, box, 54, 6).fillAndStroke("#F8FAFD", "#D8E3EF");
        put(label, x + 12, y + 9, box - 24, 8.5, false, "#5F7399");
        put(
          value,
          x + 12,
          y + 27,
          box - 24,
          16,
          true,
          kind === "LOW"
            ? "#DC2626"
            : kind === "NORMAL"
              ? "#16803D"
              : kind === "WARNING"
                ? "#B45309"
                : kind === "INFO"
                  ? "#2563EB"
                  : "#082332",
        );
      });
      y += 72;
    }
    tableHead();
  }
  function tableHead() {
    const wrapped = columns.map((col, i) =>
        wrap(col.label, sizes[i] - 12, 8, true),
      ),
      height = Math.max(...wrapped.map((lines) => lines.length)) * 12 + 12;
    doc.rect(left, y, width, height).fill("#EAF0F8");
    let x = left;
    wrapped.forEach((lines, i) => {
      lines.forEach((line, j) =>
        put(line, x + 6, y + 6 + j * 12, sizes[i] - 12, 8, true),
      );
      x += sizes[i];
    });
    y += height;
  }
  function nextPage(reference = "") {
    doc.addPage();
    header(true);
    if (reference) {
      put(reference, left + 6, y + 4, width - 12, 8, true, "#315B91");
      y += 21;
    }
  }
  function drawRow(row, index) {
    const cells = columns.map((col, i) => wrap(col.value(row), sizes[i] - 12)),
      lineCount = Math.max(...cells.map((lines) => lines.length));
    let offset = 0;
    while (offset < lineCount) {
      let fit = Math.floor((bottom - y - 12) / 14);
      if (fit < 1) {
        nextPage(offset ? `${row.id || row.materialCode} (continued)` : "");
        fit = Math.floor((bottom - y - 12) / 14);
      }
      const count = Math.min(fit, lineCount - offset),
        height = count * 14 + 12;
      doc.rect(left, y, width, height).fill(index % 2 ? "#F8FAFD" : "#FFFFFF");
      let x = left;
      cells.forEach((lines, i) => {
        for (let j = 0; j < count; j++)
          if (lines[offset + j] !== undefined)
            put(lines[offset + j], x + 6, y + 6 + j * 14, sizes[i] - 12);
        x += sizes[i];
      });
      doc
        .moveTo(left, y + height)
        .lineTo(left + width, y + height)
        .lineWidth(0.5)
        .stroke("#D8E3EF");
      y += height;
      offset += count;
    }
    const consumed = new Set(columns.flatMap((col) => col.keys));
    for (const [key, label] of COLUMNS[report.type]) {
      const value = row[key];
      if (
        consumed.has(key) ||
        value === null ||
        value === undefined ||
        value === ""
      )
        continue;
      const lines = wrap(`${label}: ${displayValue(value)}`, width - 24, 8.2);
      let offset = 0;
      while (offset < lines.length) {
        let fit = Math.floor((bottom - y - 10) / 13.5);
        if (fit < 1) {
          nextPage(`${row.id || row.materialCode} - details continued`);
          fit = Math.floor((bottom - y - 10) / 13.5);
        }
        const count = Math.min(fit, lines.length - offset),
          height = count * 13.5 + 10;
        doc.rect(left, y, width, height).fill("#F4F8FC");
        for (let j = 0; j < count; j++)
          put(
            lines[offset + j],
            left + 12,
            y + 5 + j * 13.5,
            width - 24,
            8.2,
            false,
            "#31506F",
          );
        y += height;
        offset += count;
      }
    }
    y += 5;
  }
  try {
    if (signal?.aborted)
      throw new DOMException("Request aborted", "AbortError");
    header(false);
    if (!report.rows.length) {
      put(
        "No records found for the selected filters.",
        left,
        y + 22,
        width,
        11,
        false,
        "#5F7399",
      );
    }
    for (let i = 0; i < report.rows.length; i++) {
      if (i % 20 === 0) {
        await yieldTurn();
        if (signal?.aborted)
          throw new DOMException("Request aborted", "AbortError");
      }
      drawRow(report.rows[i], i);
    }
    const range = doc.bufferedPageRange();
    for (let page = range.start; page < range.start + range.count; page++) {
      doc.switchToPage(page);
      const prior = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .moveTo(left, doc.page.height - 39)
        .lineTo(left + width, doc.page.height - 39)
        .lineWidth(0.5)
        .stroke("#D8E3EF");
      put(
        `SUMITHRA GARMENT | ${report.id.slice(0, 8)} | Snapshot values at generation time`,
        left,
        doc.page.height - 29,
        width - 100,
        7,
        false,
        "#5F7399",
      );
      put(
        `Page ${page + 1} of ${range.count}`,
        left + width - 90,
        doc.page.height - 29,
        90,
        7,
        false,
        "#5F7399",
      );
      doc.page.margins.bottom = prior;
    }
    doc.end();
    return await finished;
  } catch (error) {
    doc.destroy(error);
    throw error;
  }
}
