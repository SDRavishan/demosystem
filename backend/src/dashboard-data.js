import { z } from "zod";
import { ApiError, parse } from "./errors.js";
import { codeSchema } from "./stock-values.js";

export const dashboardQuerySchema = z
  .object({
    location: z.union([z.literal("ALL"), codeSchema]).default("ALL"),
  })
  .strict();
const allowedRoles = ["ADMIN", "STORE_MANAGER", "PRODUCTION_MANAGER"];
const number = (value) => Number(value ?? 0);
function summaryRow(row) {
  return {
    locationCode: row.code,
    locationName: row.name,
    isActive: Boolean(row.is_active),
    totalMaterials: number(row.total_materials),
    normalStock: number(row.normal_stock),
    warningStock: number(row.warning_stock),
    lowStockItems: number(row.low_stock),
  };
}

// DB reads only. The shared actor/location locks prevent permission changes
// during collection; REPEATABLE READ keeps cards, bars and lists consistent.
// No stock rows, requests or mail queues are written by this endpoint.
export async function readDashboard(db, authenticatedUser, query) {
  const filters = parse(dashboardQuerySchema, query);
  const connection = await db.getConnection();
  let begun = false;
  try {
    await connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.beginTransaction();
    begun = true;
    const [actors] = await connection.execute(
      "SELECT id, full_name, role, assigned_location, is_active FROM users WHERE id = ? FOR SHARE",
      [authenticatedUser.id],
    );
    const actor = actors[0];
    if (
      !actor?.is_active ||
      !allowedRoles.includes(actor.role) ||
      actor.role !== authenticatedUser.role ||
      (actor.role !== "ADMIN" &&
        actor.assigned_location !== authenticatedUser.assignedLocation)
    ) {
      throw new ApiError(
        403,
        "DASHBOARD_ACCESS_CHANGED",
        "Dashboard access changed. Refresh your session.",
      );
    }
    const isAdmin = actor.role === "ADMIN";
    if (
      !isAdmin &&
      (!actor.assigned_location ||
        (filters.location !== "ALL" &&
          filters.location !== actor.assigned_location))
    ) {
      throw new ApiError(
        403,
        "DASHBOARD_LOCATION_FORBIDDEN",
        "Only your assigned storage location is available.",
      );
    }
    const location = isAdmin ? filters.location : actor.assigned_location;
    let selected = null;
    if (location !== "ALL") {
      const [places] = await connection.execute(
        "SELECT code, name, is_active FROM locations WHERE code = ? FOR SHARE",
        [location],
      );
      selected = places[0];
      if (!selected || (!isAdmin && !selected.is_active))
        throw new ApiError(
          isAdmin ? 404 : 403,
          "DASHBOARD_LOCATION_UNAVAILABLE",
          "The selected storage location is unavailable.",
        );
    }
    const [locations] = isAdmin
      ? await connection.execute(
          "SELECT code, name, is_active FROM locations ORDER BY code",
        )
      : [[selected]];
    // Admin selection affects only the chart. Other dashboard sections stay global.
    const dataLocation = isAdmin ? "ALL" : location;
    const scoped = dataLocation !== "ALL";
    const [groups] = await connection.execute(
      `SELECT l.code, l.name, l.is_active, COUNT(s.material_code) AS total_materials,
        COALESCE(SUM(CASE WHEN s.quantity > m.minimum_stock THEN 1 ELSE 0 END), 0) AS normal_stock,
        COALESCE(SUM(CASE WHEN s.quantity = m.minimum_stock THEN 1 ELSE 0 END), 0) AS warning_stock,
        COALESCE(SUM(CASE WHEN s.quantity < m.minimum_stock THEN 1 ELSE 0 END), 0) AS low_stock
      FROM locations l LEFT JOIN warehouse_stock s ON s.location_code = l.code
      LEFT JOIN materials m ON m.code = s.material_code
      ${scoped ? "WHERE l.code = ?" : ""}
      GROUP BY l.code, l.name, l.is_active ORDER BY l.code`,
      scoped ? [dataLocation] : [],
    );
    const locationSummary = groups.map(summaryRow);
    const chartSummary =
      isAdmin && location !== "ALL"
        ? locationSummary.filter((row) => row.locationCode === location)
        : locationSummary;
    const totalLowStock = locationSummary.reduce(
      (total, row) => total + row.lowStockItems,
      0,
    );
    const stockOverview = chartSummary.reduce(
      (total, row) => ({
        totalRecords: total.totalRecords + row.totalMaterials,
        normal: total.normal + row.normalStock,
        warning: total.warning + row.warningStock,
        low: total.low + row.lowStockItems,
      }),
      { totalRecords: 0, normal: 0, warning: 0, low: 0 },
    );
    const [lowRows] = await connection.execute(
      `SELECT s.location_code, l.name AS location_name, s.material_code,
        m.name AS material_name, m.unit, s.quantity, m.minimum_stock,
        (m.minimum_stock - s.quantity) AS shortfall
      FROM warehouse_stock s JOIN materials m ON m.code = s.material_code
      JOIN locations l ON l.code = s.location_code
      WHERE s.quantity < m.minimum_stock ${scoped ? "AND s.location_code = ?" : ""}
      ORDER BY s.location_code, m.name, s.material_code`,
      scoped ? [dataLocation] : [],
    );
    let stats;
    let recentRequests = [];
    if (isAdmin) {
      const [totals] = await connection.execute(
        `SELECT (SELECT COUNT(*) FROM materials) AS total_materials,
          (SELECT COUNT(*) FROM users) AS total_users,
          (SELECT COUNT(*) FROM locations) AS total_locations,
          (SELECT COUNT(*) FROM stock_adjustment_requests WHERE status = 'PENDING') AS pending_adjustments`,
      );
      const row = totals[0];
      stats = {
        totalMaterials: number(row.total_materials),
        totalUsers: number(row.total_users),
        totalLocations: number(row.total_locations),
        lowStockItems: totalLowStock,
        pendingAdjustments: number(row.pending_adjustments),
      };
    } else {
      const production = actor.role === "PRODUCTION_MANAGER";
      const [requests] = await connection.execute(
        `SELECT COALESCE(SUM(status = 'PENDING'), 0) AS pending,
          COALESCE(SUM(status = 'APPROVED'), 0) AS approved,
          COALESCE(SUM(status = 'REJECTED'), 0) AS rejected
        FROM material_requests WHERE location_code = ? ${production ? "AND requested_by = ?" : ""}`,
        production ? [location, actor.id] : [location],
      );
      stats = {
        totalMaterials: stockOverview.totalRecords,
        pendingRequests: number(requests[0].pending),
      };
      if (production) {
        stats.approvedRequests = number(requests[0].approved);
        stats.rejectedRequests = number(requests[0].rejected);
        const [recent] = await connection.execute(
          `SELECT id, DATE_FORMAT(submitted_date, '%Y-%m-%d') AS submitted_date,
            DATE_FORMAT(required_date, '%Y-%m-%d') AS required_date,
            material_code, material_name, quantity, unit, status
          FROM material_requests WHERE location_code = ? AND requested_by = ?
          ORDER BY id DESC LIMIT 5`,
          [location, actor.id],
        );
        recentRequests = recent.map((row) => ({
          id: `REQ-${String(row.id).padStart(6, "0")}`,
          submittedDate: row.submitted_date,
          requiredDate: row.required_date,
          materialCode: row.material_code,
          materialName: row.material_name,
          quantity: number(row.quantity),
          unit: row.unit,
          status: row.status,
        }));
      } else {
        const [adjustments] = await connection.execute(
          `SELECT COUNT(*) AS pending_adjustments FROM stock_adjustment_requests
          WHERE location_code = ? AND requested_by = ? AND status = 'PENDING'`,
          [location, actor.id],
        );
        stats.lowStockItems = totalLowStock;
        stats.pendingAdjustments = number(adjustments[0].pending_adjustments);
      }
    }
    const dashboard = {
      role: actor.role,
      scope: {
        locationCode: location,
        locationName: selected?.name ?? "All Locations",
        isActive: selected ? Boolean(selected.is_active) : null,
      },
      locations: locations.map((row) => ({
        code: row.code,
        name: row.name,
        isActive: Boolean(row.is_active),
      })),
      stats,
      stockOverview,
      locationSummary,
      lowStock: {
        total: totalLowStock,
        items: lowRows.map((row) => ({
          locationCode: row.location_code,
          locationName: row.location_name,
          materialCode: row.material_code,
          materialName: row.material_name,
          quantity: number(row.quantity),
          minimumStock: number(row.minimum_stock),
          shortfall: number(row.shortfall),
          unit: row.unit,
        })),
      },
      ...(actor.role === "PRODUCTION_MANAGER" ? { recentRequests } : {}),
      generatedAt: new Date().toISOString(),
    };
    await connection.commit();
    begun = false;
    return dashboard;
  } catch (error) {
    if (begun) {
      try {
        await connection.rollback();
      } catch {
        connection.destroy();
      }
    }
    throw error;
  } finally {
    connection.release();
  }
}