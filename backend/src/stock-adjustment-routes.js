import { Router } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ApiError, parse } from "./errors.js";
import { inTransaction } from "./db.js";
import {
  codeSchema,
  dateSchema,
  today,
  decimal,
  thousandths,
  publicStock,
} from "./stock-values.js";
import { applyStockChange } from "./stock-writer.js";

const amount = z
  .number()
  .min(0)
  .max(999999999.999)
  .refine(
    (value) => /^(0|[1-9]\d*)(\.\d{1,3})?$/.test(String(value)),
    "Use at most three decimal places.",
  );
const version = z.number().int().min(1).max(4294967295),
  uuid = z.string().uuid();
const createSchema = z
  .object({
    requestId: uuid,
    locationCode: codeSchema,
    materialCode: codeSchema,
    systemQuantity: amount,
    physicalQuantity: amount,
    stockVersion: version,
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
const reviewSchema = z
  .object({
    requestId: uuid,
    status: z.enum(["APPROVED", "REJECTED"]),
    version,
    rejectionReason: z.string().trim().max(500).default(""),
  })
  .strict()
  .refine(
    (form) => form.status !== "REJECTED" || form.rejectionReason.length > 0,
    { path: ["rejectionReason"], message: "A rejection reason is required." },
  );
const idSchema = z
  .string()
  .regex(/^ADJ-\d{6,10}$/)
  .transform((value) => Number(value.slice(4)))
  .refine(
    (value) => value > 0 && value <= 4294967295,
    "Invalid adjustment ID.",
  );
const listSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(500).default(250),
    beforeId: z.coerce.number().int().min(1).max(4294967295).optional(),
    status: z.enum(["ALL", "PENDING", "APPROVED", "REJECTED"]).default("ALL"),
    location: z.union([z.literal("ALL"), codeSchema]).optional(),
    search: z.string().trim().max(120).default(""),
    fromDate: z.union([z.literal(""), dateSchema]).optional(),
    toDate: z.union([z.literal(""), dateSchema]).optional(),
  })
  .strict()
  .refine(
    (form) => !form.fromDate || !form.toDate || form.fromDate <= form.toDate,
    {
      path: ["fromDate"],
      message: "Submitted From cannot be later than Submitted To.",
    },
  );
const selection = `SELECT r.*, DATE_FORMAT(r.submitted_date, '%Y-%m-%d') AS submitted_day,
 s.quantity AS current_quantity, s.version AS current_stock_version, m.unit AS current_unit, l.is_active AS location_active
 FROM stock_adjustment_requests r JOIN locations l ON l.code = r.location_code
 LEFT JOIN warehouse_stock s ON s.location_code = r.location_code AND s.material_code = r.material_code
 LEFT JOIN materials m ON m.code = r.material_code
 JOIN users viewer ON viewer.id = ? AND viewer.is_active = 1`;
const scope = `(viewer.role = 'ADMIN' OR (viewer.role = 'STORE_MANAGER' AND viewer.assigned_location = r.location_code
 AND r.requested_by = viewer.id AND l.is_active = 1))`;
export function adjustmentReview(row) {
  const currentQuantity =
    row.current_quantity == null ? null : Number(row.current_quantity);
  let blockReason = "";
  if (row.status !== "PENDING")
    blockReason = "This adjustment has already been reviewed.";
  else if (!row.location_active)
    blockReason =
      "The location is inactive. Reject this request or restore the location before approval.";
  else if (currentQuantity === null || row.current_stock_version == null)
    blockReason = "The current stock record is unavailable.";
  else if (row.current_unit !== row.unit)
    blockReason =
      "The material unit changed. A new physical count is required.";
  else if (
    Number(row.current_stock_version) !== Number(row.stock_version) ||
    thousandths(row.current_quantity) !== thousandths(row.system_quantity)
  )
    blockReason =
      "Stock moved after submission. Reject this request and ask the Store Manager to recount and submit a new request.";
  return { canApprove: !blockReason, currentQuantity, blockReason };
}
export function publicAdjustment(row) {
  const difference =
    (thousandths(row.physical_quantity) - thousandths(row.system_quantity)) /
    1000;
  return {
    id: `ADJ-${String(row.id).padStart(6, "0")}`,
    sequence: Number(row.id),
    requestedBy: row.requested_by,
    requestedByName: row.requested_by_name,
    locationCode: row.location_code,
    locationName: row.location_name,
    materialCode: row.material_code,
    materialName: row.material_name,
    unit: row.unit,
    systemQuantity: Number(row.system_quantity),
    physicalQuantity: Number(row.physical_quantity),
    stockVersion: Number(row.stock_version),
    difference,
    direction: difference > 0 ? "INCREASE" : "DECREASE",
    reason: row.reason,
    status: row.status,
    submittedDate: row.submitted_day,
    createdAt: row.created_at,
    reviewedBy: row.reviewed_by ?? null,
    reviewedByName: row.reviewed_by_name ?? null,
    reviewedAt: row.reviewed_at ?? null,
    rejectionReason: row.rejection_reason ?? "",
    appliedTransactionId: row.applied_transaction_id
      ? `TXN-${String(row.applied_transaction_id).padStart(6, "0")}`
      : null,
    version: Number(row.version),
    review: adjustmentReview(row),
  };
}
async function readRequest(connection, actorId, id, lock = false) {
  const [rows] = await connection.execute(
    `${selection} WHERE ${scope} AND r.id = ?${lock ? " FOR SHARE" : ""}`,
    [actorId, id],
  );
  if (!rows[0])
    throw new ApiError(
      404,
      "ADJUSTMENT_NOT_FOUND",
      "Adjustment not found or unavailable to this account.",
    );
  return publicAdjustment(rows[0]);
}
async function lockActor(connection, user, role, locationCode) {
  // Same order as existing administrative account/catalog mutations.
  if (role === "ADMIN")
    await connection.execute(
      "SELECT id FROM users WHERE role = 'ADMIN' AND is_active = 1 ORDER BY id FOR UPDATE",
    );
  const [people] = await connection.execute(
    "SELECT id, full_name, role, assigned_location, is_active FROM users WHERE id = ? FOR UPDATE",
    [user.id],
  );
  const actor = people[0];
  if (
    !actor?.is_active ||
    actor.role !== role ||
    (role === "STORE_MANAGER" &&
      (actor.assigned_location !== locationCode ||
        actor.assigned_location !== user.assignedLocation))
  )
    throw new ApiError(
      403,
      "ADJUSTMENT_FORBIDDEN",
      "An authorized active account is required for this location.",
    );
  return actor;
}
async function locationRow(connection, code) {
  const [rows] = await connection.execute(
    "SELECT code, name, is_active FROM locations WHERE code = ? FOR SHARE",
    [code],
  );
  return rows[0];
}
async function countRows(connection, locationCode, materialCode) {
  const [materials] = await connection.execute(
    "SELECT code, name, unit, minimum_stock FROM materials WHERE code = ? FOR SHARE",
    [materialCode],
  );
  const [stocks] = await connection.execute(
    "SELECT quantity, version, low_alert_open FROM warehouse_stock WHERE location_code = ? AND material_code = ? FOR UPDATE",
    [locationCode, materialCode],
  );
  return { material: materials[0], stock: stocks[0] };
}
async function previousOperation(connection, actor, key, kind, payload) {
  const hash = createHash("sha256")
    .update(JSON.stringify({ kind, ...payload }))
    .digest("hex");
  const [rows] = await connection.execute(
    "SELECT operation_hash, kind, adjustment_id FROM stock_adjustment_operations WHERE actor_id = ? AND request_key = ?",
    [actor.id, key],
  );
  if (rows[0] && (rows[0].operation_hash !== hash || rows[0].kind !== kind))
    throw new ApiError(
      409,
      "ADJUSTMENT_ID_CONFLICT",
      "This operation ID was already used for different details.",
    );
  return { hash, old: rows[0] };
}
async function remember(connection, actor, key, hash, kind, id) {
  await connection.execute(
    `INSERT INTO stock_adjustment_operations
 (actor_id, request_key, operation_hash, kind, adjustment_id, created_at) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
    [actor.id, key, hash, kind, id],
  );
}
async function write(db, operation) {
  try {
    return await inTransaction(db, operation);
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      if (/uq_pending_adjustment/.test(error.sqlMessage ?? error.message ?? ""))
        throw new ApiError(
          409,
          "ADJUSTMENT_PENDING",
          "A pending adjustment already exists for this material at this location.",
        );
      throw new ApiError(
        409,
        "ADJUSTMENT_CONFLICT",
        "An adjustment or operation already exists. Refresh before continuing.",
      );
    }
    throw error;
  }
}
export function stockAdjustmentRoutes(db, security) {
  const router = Router();
  router.use(
    security.requireAuth,
    security.requireRole("ADMIN", "STORE_MANAGER"),
  );
  router.get(
    "/snapshot/:material",
    security.requireRole("STORE_MANAGER"),
    async (req, res) => {
      const material = parse(codeSchema, req.params.material);
      parse(z.object({}).strict(), req.query);
      const [rows] = await db.execute(
        `SELECT s.location_code, s.material_code, s.quantity, s.version,
   m.name AS material_name, m.unit, m.minimum_stock, c.name AS category_name, l.name AS location_name
   FROM warehouse_stock s JOIN materials m ON m.code = s.material_code JOIN categories c ON c.code = m.category_code
   JOIN locations l ON l.code = s.location_code JOIN users actor ON actor.id = ? AND actor.is_active = 1
   WHERE actor.role = 'STORE_MANAGER' AND actor.assigned_location = s.location_code AND l.is_active = 1 AND s.material_code = ?`,
        [req.user.id, material],
      );
      if (!rows[0])
        throw new ApiError(
          404,
          "ADJUSTMENT_STOCK_MISSING",
          "No stock record exists for this material at your assigned active location.",
        );
      res.json({ success: true, snapshot: publicStock(rows[0]) });
    },
  );
  router.get("/", async (req, res) => {
    const form = parse(listSchema, req.query),
      values = [req.user.id];
    let where = scope;
    if (
      req.user.role !== "ADMIN" &&
      form.location &&
      form.location !== "ALL" &&
      form.location !== req.user.assignedLocation
    )
      throw new ApiError(
        403,
        "ADJUSTMENT_FORBIDDEN",
        "Only your assigned location is available.",
      );
    for (const [condition, value] of [
      ["r.status = ?", form.status !== "ALL" ? form.status : null],
      [
        "r.location_code = ?",
        form.location && form.location !== "ALL" ? form.location : null,
      ],
      ["r.submitted_date >= ?", form.fromDate || null],
      ["r.submitted_date <= ?", form.toDate || null],
      ["r.id < ?", form.beforeId ?? null],
    ])
      if (value !== null) {
        where += ` AND ${condition}`;
        values.push(value);
      }
    if (form.search) {
      where +=
        " AND (LOCATE(?, LOWER(r.material_code)) > 0 OR LOCATE(?, LOWER(r.material_name)) > 0)";
      values.push(form.search.toLowerCase(), form.search.toLowerCase());
    }
    const [rows] = await db.execute(
        `${selection} WHERE ${where} ORDER BY r.id DESC LIMIT ${form.limit + 1}`,
        values,
      ),
      hasMore = rows.length > form.limit,
      page = rows.slice(0, form.limit);
    res.json({
      success: true,
      requests: page.map(publicAdjustment),
      hasMore,
      nextBeforeId: hasMore ? Number(page.at(-1).id) : null,
    });
  });
  router.get("/:id", async (req, res) => {
    const id = parse(idSchema, req.params.id);
    res.json({
      success: true,
      request: await readRequest(db, req.user.id, id),
    });
  });
  router.post(
    "/",
    security.requireRole("STORE_MANAGER"),
    security.requireCsrf,
    async (req, res) => {
      const form = parse(createSchema, req.body);
      const result = await write(db, async (connection) => {
        const actor = await lockActor(
            connection,
            req.user,
            "STORE_MANAGER",
            form.locationCode,
          ),
          location = await locationRow(connection, actor.assigned_location);
        if (!location?.is_active)
          throw new ApiError(
            403,
            "ADJUSTMENT_FORBIDDEN",
            "An active assigned location is required.",
          );
        const payload = {
          locationCode: location.code,
          materialCode: form.materialCode,
          systemQuantity: decimal(thousandths(form.systemQuantity)),
          physicalQuantity: decimal(thousandths(form.physicalQuantity)),
          stockVersion: form.stockVersion,
          reason: form.reason,
        };
        const op = await previousOperation(
          connection,
          actor,
          form.requestId,
          "CREATE",
          payload,
        );
        if (op.old)
          return {
            request: await readRequest(
              connection,
              actor.id,
              op.old.adjustment_id,
              true,
            ),
            replayed: true,
          };
        const { material, stock } = await countRows(
          connection,
          location.code,
          form.materialCode,
        );
        if (!material || !stock)
          throw new ApiError(
            409,
            "ADJUSTMENT_STOCK_MISSING",
            "An existing material and stock record are required at your location.",
          );
        if (
          Number(stock.version) !== form.stockVersion ||
          thousandths(stock.quantity) !== thousandths(form.systemQuantity)
        )
          throw new ApiError(
            409,
            "ADJUSTMENT_STOCK_CHANGED",
            "Stock changed while the form was open. Reload the system quantity, recount and submit again.",
          );
        if (thousandths(stock.quantity) === thousandths(form.physicalQuantity))
          throw new ApiError(
            409,
            "ADJUSTMENT_NO_DIFFERENCE",
            "System and physical quantities match. No adjustment is needed.",
          );
        const [pending] = await connection.execute(
          "SELECT id FROM stock_adjustment_requests WHERE location_code = ? AND material_code = ? AND status = 'PENDING' FOR SHARE",
          [location.code, material.code],
        );
        if (pending.length)
          throw new ApiError(
            409,
            "ADJUSTMENT_PENDING",
            "A pending adjustment already exists for this material at this location.",
          );
        const [insert] = await connection.execute(
          `INSERT INTO stock_adjustment_requests
    (requested_by, requested_by_name, location_code, location_name, material_code, material_name, unit,
    system_quantity, physical_quantity, stock_version, reason, submitted_date, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
          [
            actor.id,
            actor.full_name,
            location.code,
            location.name,
            material.code,
            material.name,
            material.unit,
            decimal(thousandths(stock.quantity)),
            payload.physicalQuantity,
            Number(stock.version),
            form.reason,
            today(),
          ],
        );
        await remember(
          connection,
          actor,
          form.requestId,
          op.hash,
          "CREATE",
          insert.insertId,
        );
        return {
          request: await readRequest(
            connection,
            actor.id,
            insert.insertId,
            true,
          ),
          replayed: false,
        };
      });
      res
        .status(result.replayed ? 200 : 201)
        .json({ success: true, ...result });
    },
  );
  router.put(
    "/:id/status",
    security.requireRole("ADMIN"),
    security.requireCsrf,
    async (req, res) => {
      const id = parse(idSchema, req.params.id),
        form = parse(reviewSchema, req.body);
      const result = await write(db, async (connection) => {
        const actor = await lockActor(connection, req.user, "ADMIN");
        const op = await previousOperation(
          connection,
          actor,
          form.requestId,
          "REVIEW",
          {
            id,
            status: form.status,
            version: form.version,
            rejectionReason:
              form.status === "REJECTED" ? form.rejectionReason : "",
          },
        );
        if (op.old)
          return {
            request: await readRequest(
              connection,
              actor.id,
              op.old.adjustment_id,
              true,
            ),
            replayed: true,
          };
        // Keys are immutable. Lock in the same order as submission and stock movement:
        // location -> material -> stock -> request. This avoids stock/request lock inversion.
        const [keys] = await connection.execute(
          "SELECT id, location_code, material_code FROM stock_adjustment_requests WHERE id = ?",
          [id],
        );
        if (!keys[0])
          throw new ApiError(
            404,
            "ADJUSTMENT_NOT_FOUND",
            "Stock adjustment not found.",
          );
        const location = await locationRow(connection, keys[0].location_code);
        const { material, stock } = await countRows(
          connection,
          keys[0].location_code,
          keys[0].material_code,
        );
        const [requests] = await connection.execute(
            "SELECT * FROM stock_adjustment_requests WHERE id = ? FOR UPDATE",
            [id],
          ),
          old = requests[0];
        if (!old)
          throw new ApiError(
            404,
            "ADJUSTMENT_NOT_FOUND",
            "Stock adjustment not found.",
          );
        if (old.status !== "PENDING")
          throw new ApiError(
            409,
            "ADJUSTMENT_ALREADY_REVIEWED",
            "This adjustment has already been reviewed. Refresh the list.",
          );
        if (Number(old.version) !== form.version)
          throw new ApiError(
            409,
            "ADJUSTMENT_CHANGED",
            "This request changed. Refresh and reopen its details.",
          );
        let transactionId = null;
        if (form.status === "APPROVED") {
          if (!location?.is_active)
            throw new ApiError(
              409,
              "ADJUSTMENT_LOCATION_INACTIVE",
              "An inactive location cannot receive stock adjustments. Reject this request or restore the location.",
            );
          if (!material || !stock)
            throw new ApiError(
              409,
              "ADJUSTMENT_STOCK_MISSING",
              "The current stock record is unavailable.",
            );
          if (material.unit !== old.unit)
            throw new ApiError(
              409,
              "ADJUSTMENT_UNIT_CHANGED",
              "The material unit changed. Reject this request and request a new physical count.",
            );
          if (
            Number(stock.version) !== Number(old.stock_version) ||
            thousandths(stock.quantity) !== thousandths(old.system_quantity)
          )
            throw new ApiError(
              409,
              "ADJUSTMENT_STOCK_CHANGED",
              "Stock moved after submission. Reject this request and ask for a new physical count.",
            );
          const applied = await applyStockChange(connection, {
            actor,
            material,
            old: stock,
            locationCode: old.location_code,
            type: "ADJUSTMENT",
            date: today(),
            next: thousandths(old.physical_quantity),
            notes: `Approved stock adjustment ADJ-${String(old.id).padStart(6, "0")}. Full reason is recorded in the adjustment request.`,
            adjustmentId: old.id,
          });
          transactionId = applied.transaction.sequence;
        }
        await connection.execute(
          `UPDATE stock_adjustment_requests SET status = ?, reviewed_by = ?, reviewed_by_name = ?,
    reviewed_at = UTC_TIMESTAMP(3), rejection_reason = ?, applied_transaction_id = ?, version = version + 1 WHERE id = ? AND status = 'PENDING' AND version = ?`,
          [
            form.status,
            actor.id,
            actor.full_name,
            form.status === "REJECTED" ? form.rejectionReason : "",
            transactionId,
            id,
            form.version,
          ],
        );
        await remember(
          connection,
          actor,
          form.requestId,
          op.hash,
          "REVIEW",
          id,
        );
        return {
          request: await readRequest(connection, actor.id, id, true),
          replayed: false,
        };
      });
      res.json({ success: true, ...result });
    },
  );
  return router;
}
