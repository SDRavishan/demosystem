import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { parse } from "./errors.js";
import {
  createReport,
  loadReport,
  reportPage,
  reportLocations,
} from "./report-data.js";
import {
  REPORT_LIMIT,
  REPORT_TTL_SECONDS,
  REPORTS_PER_USER,
} from "./report-definitions.js";
import { renderReportPdf } from "./report-pdf.js";
export function reportRoutes(db, security) {
  const router = Router();
  router.use(
    security.requireAuth,
    security.requireRole("ADMIN", "STORE_MANAGER"),
  );
  const generationLimit = rateLimit({
    windowMs: 60000,
    limit: 10,
    keyGenerator: (req) => req.user.id,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      success: false,
      code: "REPORT_RATE_LIMITED",
      message: "Too many report generations. Wait a minute and try again.",
    },
  });
  const exportLimit = rateLimit({
    windowMs: 60000,
    limit: 20,
    keyGenerator: (req) => req.user.id,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      success: false,
      code: "REPORT_RATE_LIMITED",
      message: "Too many PDF downloads. Wait a minute and try again.",
    },
  });
  router.get("/options", async (req, res) => {
    parse(z.object({}).strict(), req.query);
    res.json({
      success: true,
      locations: await reportLocations(db, req.user),
      maxRows: REPORT_LIMIT,
      snapshotSeconds: REPORT_TTL_SECONDS,
      maxSnapshots: REPORTS_PER_USER,
    });
  });
  router.post("/", security.requireCsrf, generationLimit, async (req, res) => {
    parse(z.object({}).strict(), req.query);
    const report = await createReport(db, req.user, req.body);
    res.status(201).json({ success: true, report: reportPage(report) });
  });
  router.get("/:id", async (req, res) => {
    const { page } = parse(
      z
        .object({ page: z.coerce.number().int().min(1).max(40).default(1) })
        .strict(),
      req.query,
    );
    const report = await loadReport(db, req.user, req.params.id);
    res.json({ success: true, report: reportPage(report, page) });
  });
  router.get("/:id/pdf", exportLimit, async (req, res) => {
    parse(z.object({}).strict(), req.query);
    const controller = new AbortController();
    const abort = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once("close", abort);
    try {
      const report = await loadReport(db, req.user, req.params.id),
        buffer = await renderReportPdf(report, { signal: controller.signal });
      // Recheck account, scope and TTL after potentially lengthy PDF layout.
      await loadReport(db, req.user, req.params.id);
      if (controller.signal.aborted) return;
      const stamp = report.generatedAt.replace(/[^0-9]/g, "").slice(0, 14),
        file = `sumithra-${report.type.toLowerCase()}-${stamp}-${report.id.slice(0, 8)}.pdf`;
      res.attachment(file);
      res
        .type("application/pdf")
        .set("Content-Length", String(buffer.length))
        .send(buffer);
    } catch (error) {
      if (error.name !== "AbortError") throw error;
    } finally {
      res.removeListener("close", abort);
    }
  });
  return router;
}