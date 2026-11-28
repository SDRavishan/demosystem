import { Router } from "express";
import { readDashboard } from "./dashboard-data.js";
export function dashboardRoutes(db, security) {
  const router = Router();
  router.use(
    security.requireAuth,
    security.requireRole("ADMIN", "STORE_MANAGER", "PRODUCTION_MANAGER"),
  );
  router.get("/", async (req, res) => {
    const dashboard = await readDashboard(db, req.user, req.query);
    res.set("Cache-Control", "no-store").json({ success: true, dashboard });
  });
  return router;
}