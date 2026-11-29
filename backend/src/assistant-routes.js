import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { ApiError, parse } from "./errors.js";
import { readAssistantConfig } from "./assistant-config.js";
import { assertStockQuestion, prepareQuestion } from "./assistant-question.js";
import { createGeminiPlanner } from "./assistant-provider.js";
import {
  assistantCatalog,
  executeStockPlan,
  stockReply,
} from "./assistant-data.js";
import { reserveAssistantUsage } from "./assistant-usage.js";
const schema = z
  .object({
    message: z.string().trim().min(1).max(500),
    language: z
      .enum(["AUTO", "ENGLISH", "SINHALA", "SINGLISH"])
      .default("AUTO"),
  })
  .strict();
export function stockAssistantRoutes(
  db,
  security,
  {
    settings = readAssistantConfig(),
    planner = createGeminiPlanner(settings),
  } = {},
) {
  const router = Router();
  router.use(
    security.requireAuth,
    security.requireRole("ADMIN", "STORE_MANAGER", "PRODUCTION_MANAGER"),
  );
  const limits = rateLimit({
    windowMs: 60000,
    limit: 6,
    keyGenerator: (req) => req.user.id,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      success: false,
      code: "ASSISTANT_RATE_LIMIT",
      message: "Please wait a minute before asking more stock questions.",
    },
  });
  router.post("/messages", security.requireCsrf, limits, async (req, res) => {
    parse(z.object({}).strict(), req.query);
    const form = parse(schema, req.body);
    assertStockQuestion(form.message);
    if (!settings.enabled || !settings.apiKey)
      throw new ApiError(
        503,
        "ASSISTANT_NOT_CONFIGURED",
        "The assistant is not configured. Please contact the administrator.",
      );
    const catalog = await assistantCatalog(db, req.user);
    const prepared = prepareQuestion(form.message, catalog, form.language);
    if (res.destroyed) return;
    await reserveAssistantUsage(db, req.user.id, settings);
    if (res.destroyed) return;
    const controller = new AbortController();
    const abort = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once("close", abort);
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const plan = await planner(prepared.safeQuestion, controller.signal);
      if (controller.signal.aborted)
        throw new DOMException("Request aborted", "AbortError");
      const result = await executeStockPlan(db, req.user, prepared, plan);
      if (controller.signal.aborted)
        throw new DOMException("Request aborted", "AbortError");
      res.set("Cache-Control", "no-store").json({
        success: true,
        message: {
          reply: stockReply(result, prepared.language),
          language: prepared.language,
          ...result,
        },
      });
    } catch (error) {
      if (error.name === "AbortError" && !res.destroyed)
        throw new ApiError(
          504,
          "ASSISTANT_TIMEOUT",
          "The assistant timed out. Please try again later.",
        );
      if (error.name !== "AbortError") throw error;
    } finally {
      clearTimeout(timer);
      res.removeListener("close", abort);
    }
  });
  return router;
}