import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { renderReportPdf, supportsReportText } from "../src/report-pdf.js";
import {
  REPORT_NAMES,
  COLUMNS,
  summaryFor,
} from "../src/report-definitions.js";
const rows = {
  STOCK: [
    {
      location: "LOC-001 - Polgahawela",
      materialCode: "M001",
      materialName: "Cotton Fabric",
      quantity: 40.125,
      unit: "m",
      minimum: 50,
      status: "LOW",
    },
  ],
  TRANSACTIONS: [
    {
      id: "TXN-000013",
      dateText: "25/11/2026",
      location: "LOC-001",
      type: "ADJUSTMENT",
      typeText: "Adjustment",
      materialCode: "M001",
      materialName: "Cotton Fabric",
      quantity: -20.125,
      unit: "m",
      notes: "APPROVED PHYSICAL COUNT NOTE END",
    },
  ],
  REQUESTS: [
    {
      id: "REQ-000001",
      dateText: "25/11/2026",
      location: "LOC-001",
      requestedByName: "Kasun",
      materialCode: "M001",
      materialName: "Cotton Fabric",
      quantity: 100,
      unit: "m",
      requiredDateText: "28/11/2026",
      reason: "REQUEST REASON END",
      status: "PENDING",
    },
  ],
  ADJUSTMENTS: [
    {
      id: "ADJ-000001",
      dateText: "25/11/2026",
      location: "LOC-001",
      requestedByName: "Nimal",
      materialCode: "M001",
      materialName: "Cotton Fabric",
      systemQuantity: 200,
      physicalQuantity: 180,
      difference: -20,
      unit: "m",
      reason: "ADJUSTMENT REASON END",
      status: "REJECTED",
      reviewedByName: "Administrator",
      reviewedDateText: "25/11/2026",
      rejectionReason: "REJECTION REASON END",
    },
  ],
  TRANSFERS: [
    {
      id: "TRF-000001",
      dateText: "25/11/2026",
      fromLocation: "LOC-001",
      toLocation: "LOC-002",
      sentByName: "Nimal",
      materialCode: "M001",
      materialName: "Cotton Fabric",
      quantity: 20,
      unit: "m",
      reason: "TRANSFER REASON END",
      status: "RECEIVED",
      receivedByName: "Receiver",
      receivedDateText: "26/11/2026",
      issueReason: "ISSUE DETAILS END",
    },
  ],
};
function report(type, data = rows[type]) {
  return {
    id: "00d17fc3-86ac-4c0e-9121-8c60377b9ce3",
    type,
    title: REPORT_NAMES[type],
    generatedAt: "2026-11-25T12:00:00Z",
    generatedBy: "Test User",
    filterDetails: ["Location: All Locations", "Illustrative test data"],
    summary: summaryFor(type, data),
    columns: COLUMNS[type],
    total: data.length,
    rows: data,
  };
}
const poppler = spawnSync("pdftotext", ["-v"]).status === 0;
async function extract(buffer) {
  const dir = await mkdtemp(join(tmpdir(), "sumithra-pdf-"));
  try {
    const file = join(dir, "report.pdf");
    await writeFile(file, buffer);
    return {
      text: execFileSync("pdftotext", ["-layout", file, "-"], {
        encoding: "utf8",
      }),
      info: execFileSync("pdfinfo", [file], { encoding: "utf8" }),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
for (const type of Object.keys(rows))
  test(`${type}: valid standard-font PDF, business details retained`, async (t) => {
    const bytes = await renderReportPdf(report(type));
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
    assert.ok(bytes.includes(Buffer.from("/BaseFont /Helvetica")));
    assert.ok(bytes.includes(Buffer.from("/BaseFont /Helvetica-Bold")));
    assert.ok(!bytes.includes(Buffer.from("/FontFile2")));
    assert.ok(bytes.length > 1000);
    if (!poppler) {
      t.diagnostic(
        "Optional Poppler text extraction skipped; pdftotext/pdfinfo are not installed.",
      );
      return;
    }
    const { text, info } = await extract(bytes);
    assert.match(info, /Pages:\s+1\b/);
    assert.ok(text.includes(REPORT_NAMES[type]));
    assert.ok(text.includes("Page 1 of 1"));
    assert.ok(text.includes("M001"));
    if (type === "TRANSACTIONS") {
      assert.ok(text.includes("-20.125"));
      assert.ok(text.includes("APPROVED PHYSICAL COUNT NOTE END"));
    }
    if (type === "REQUESTS") assert.ok(text.includes("REQUEST REASON END"));
    if (type === "ADJUSTMENTS") {
      assert.ok(text.includes("ADJUSTMENT REASON END"));
      assert.ok(text.includes("REJECTION REASON END"));
      assert.ok(text.includes("Administrator"));
    }
    if (type === "TRANSFERS") {
      assert.ok(text.includes("TRANSFER REASON END"));
      assert.ok(text.includes("ISSUE DETAILS END"));
      assert.ok(text.includes("Receiver"));
    }
  });
test("empty report exports gracefully", async () => {
  const bytes = await renderReportPdf(report("STOCK", []));
  if (poppler) assert.match((await extract(bytes)).text, /No records found/);
});
test("multi-page long reasons keep tail text, repeated headers and accurate footer count", async () => {
  const data = Array.from({ length: 24 }, (_, i) => ({
    ...rows.ADJUSTMENTS[0],
    id: `ADJ-${String(i + 1).padStart(6, "0")}`,
    reason:
      `RECORD ${i + 1} ` +
      "Physical count needs correction. ".repeat(30) +
      `TAIL_MARKER_${i + 1}`,
  }));
  const bytes = await renderReportPdf(report("ADJUSTMENTS", data));
  if (poppler) {
    const { text, info } = await extract(bytes),
      pages = Number(/Pages:\s+(\d+)/.exec(info)[1]);
    assert.ok(pages > 2);
    for (let i = 1; i <= 24; i++) assert.ok(text.includes(`TAIL_MARKER_${i}`));
    assert.ok(text.includes(`Page ${pages} of ${pages}`));
    assert.ok(text.split("Record ID").length - 1 >= pages);
  }
});
test("one record with many explicit newlines flows across pages without clipping", async () => {
  const reason = Array.from({ length: 160 }, (_, i) => `LINE_${i + 1}`).join(
    "\n",
  );
  const bytes = await renderReportPdf(
    report("REQUESTS", [{ ...rows.REQUESTS[0], reason }]),
  );
  if (poppler) {
    const { text, info } = await extract(bytes);
    assert.match(text, /LINE_160/);
    assert.match(text, /details continued/);
    assert.ok(Number(/Pages:\s+(\d+)/.exec(info)[1]) > 2);
  }
});
test("standard fonts support English, Western Latin and common punctuation", () => {
  assert.ok(
    supportsReportText(
      "English stock 123.125 m café – request’s reason € £\n\t",
    ),
  );
  assert.equal(supportsReportText("😀"), false);
  assert.equal(supportsReportText("bad\u0000control"), false);
});
for (const text of ["😀", "bad\u0000control", "தமிழ்", "සිංහල"])
  test(`unsupported text fails explicitly rather than lost glyphs ${JSON.stringify(text)}`, async () =>
    assert.rejects(
      renderReportPdf(
        report("STOCK", [{ ...rows.STOCK[0], materialName: text }]),
      ),
      (e) => e.code === "REPORT_UNSUPPORTED_TEXT",
    ));
test("already-aborted export stops cleanly", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    renderReportPdf(report("STOCK"), { signal: controller.signal }),
    (e) => e.name === "AbortError",
  );
});
test("in-progress export yields and permits cancellation", async () => {
  const controller = new AbortController(),
    promise = renderReportPdf(
      report(
        "STOCK",
        Array.from({ length: 500 }, () => rows.STOCK[0]),
      ),
      { signal: controller.signal },
    );
  setImmediate(() => controller.abort());
  await assert.rejects(promise, (e) => e.name === "AbortError");
});
