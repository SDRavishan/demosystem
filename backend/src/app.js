import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { authRoutes } from "./auth-routes.js";
import { userRoutes } from "./user-routes.js";
import { locationRoutes } from "./location-routes.js";
import { categoryRoutes } from "./category-routes.js";
import { materialRoutes, verifyCategoryUnused } from "./material-routes.js";
import { stockRoutes, transactionRoutes } from "./stock-routes.js";
import { materialRequestRoutes } from "./material-request-routes.js";
import { stockAdjustmentRoutes } from "./stock-adjustment-routes.js";
import { stockTransferRoutes } from "./stock-transfer-routes.js";
import { reportRoutes } from "./report-routes.js";
import { dashboardRoutes } from "./dashboard-routes.js";
import { stockAssistantRoutes } from "./assistant-routes.js";
import { ApiError, errorHandler } from "./errors.js";
import { createAuthentication, requireTrustedOrigin } from "./security.js";

export function createApp(
  db,
  config,
  {
    verifyLocationCanDeactivate = null,
    verifyCategoryCanDelete = verifyCategoryUnused,
    verifyMaterialCanDelete = null,
    assistantOptions = {},
  } = {},
) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxyHops || false);
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.set("X-Request-ID", req.requestId);
    next();
  });
  app.use(helmet());
  app.use(
    cors({
      origin: config.origin,
      credentials: true,
      methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "X-CSRF-Token"],
      exposedHeaders: ["Content-Disposition", "X-Request-ID"],
    }),
  );
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(
    "/api",
    rateLimit({
      windowMs: 60 * 1000,
      limit: 200,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: {
        success: false,
        code: "RATE_LIMITED",
        message: "Too many requests. Please try again shortly.",
      },
    }),
  );
  app.use("/api", requireTrustedOrigin(config));
  app.use(express.json({ limit: "16kb" }));
  app.use(cookieParser());
  app.use("/api", (req, res, next) => {
    if (
      !["GET", "HEAD", "OPTIONS", "DELETE"].includes(req.method) &&
      !req.is("application/json")
    ) {
      throw new ApiError(415, "JSON_REQUIRED", "Send application/json.");
    }
    next();
  });

  const security = createAuthentication(db, config);
  app.get("/api/health", async (req, res) => {
    await db.execute("SELECT 1");
    res.json({
      success: true,
      message: "Backend is running.",
      database: "Connected",
    });
  });
  app.use("/api/auth", authRoutes(db, config, security));
  app.use("/api/users", userRoutes(db, security));
  app.use(
    "/api/locations",
    locationRoutes(db, security, { verifyLocationCanDeactivate }),
  );
  app.use(
    "/api/categories",
    categoryRoutes(db, security, { verifyCategoryCanDelete }),
  );
  app.use(
    "/api/materials",
    materialRoutes(db, security, { verifyMaterialCanDelete }),
  );
  app.use("/api/stock", stockRoutes(db, security));
  app.use("/api/transactions", transactionRoutes(db, security));
  app.use("/api/material-requests", materialRequestRoutes(db, security));
  app.use("/api/stock-adjustments", stockAdjustmentRoutes(db, security));
  app.use("/api/stock-transfers", stockTransferRoutes(db, security));
  app.use("/api/reports", reportRoutes(db, security));
  app.use("/api/dashboard", dashboardRoutes(db, security));
  app.use(
    "/api/stock-assistant",
    stockAssistantRoutes(db, security, assistantOptions),
  );
  app.use((req, res) =>
    res.status(404).json({
      success: false,
      code: "NOT_FOUND",
      message: "API endpoint not found.",
    }),
  );
  app.use(errorHandler);
  return app;
}