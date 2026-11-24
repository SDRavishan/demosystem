import { Router } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ApiError, parse } from "./errors.js";
import { inTransaction } from "./db.js";
import {
  codeSchema,
  quantitySchema,
  dateSchema,
  today,
  decimal,
  thousandths,
} from "./stock-values.js";

const uuid = z.string().uuid();
const statusSchema = z.enum(["PENDING", "APPROVED", "REJECTED"]);
const createSchema = z
  .object({
    requestId: uuid,
    locationCode: codeSchema,
    materialCode: codeSchema,
    quantity: quantitySchema,
    requiredDate: dateSchema,
    reason: z
      .string()
      .trim()
      .min(1, "Explain why this material is needed.")
      .max(500),
  })
  .strict();
const reviewSchema = z
  .object({
    requestId: uuid,
    locationCode: codeSchema,
    status: z.enum(["APPROVED", "REJECTED"]),
    version: z.number().int().min(1).max(4294967295),
  })
  .strict();
const idSchema = z
  .string()
  .regex(/^REQ-\d{6,10}$/)
  .transform((value) => Number(value.slice(4)))
  .refine(
    (value) => Number.isInteger(value) && value >= 1 && value <= 4294967295,
    "Invalid request ID.",
  );
const listSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(500).default(250),
    beforeId: z.coerce.number().int().min(1).max(4294967295).optional(),
    status: z.union([z.literal("ALL"), statusSchema]).default("ALL"),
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
const selection = `SELECT r.*, DATE_FORMAT(r.required_date, '%Y-%m-%d') AS required_day,
 DATE_FORMAT(r.submitted_date, '%Y-%m-%d') AS submitted_day FROM material_requests r
 JOIN locations l ON l.code = r.location_code
 JOIN users viewer ON viewer.id = ? AND viewer.is_active = 1`;
const scope = `(viewer.role = 'ADMIN' OR (l.is_active = 1 AND viewer.assigned_location = r.location_code
 AND (viewer.role = 'STORE_MANAGER' OR (viewer.role = 'PRODUCTION_MANAGER' AND r.requested_by = viewer.id))))`;
export function publicRequest(row) {
  return {
    id: `REQ-${String(row.id).padStart(6, "0")}`,
    sequence: Number(row.id),
    requestedBy: row.requested_by,
    requestedByName: row.requested_by_name,
    locationCode: row.location_code,
    locationName: row.location_name,
    materialCode: row.material_code,
    materialName: row.material_name,
    quantity: Number(row.quantity),
    unit: row.unit,
    requiredDate: row.required_day,
    reason: row.reason,
    status: row.status,
    submittedDate: row.submitted_day,
    createdAt: row.created_at,
    reviewedBy: row.reviewed_by ?? null,
    reviewedByName: row.reviewed_by_name ?? null,
    reviewedAt: row.reviewed_at ?? null,
    version: Number(row.version),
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
      "REQUEST_NOT_FOUND",
      "Material request not found or unavailable to this account.",
    );
  return publicRequest(rows[0]);
}
async function lockActor(connection, user, role, locationCode) {
  const [users] = await connection.execute(
    "SELECT id, full_name, role, assigned_location, is_active FROM users WHERE id = ? FOR UPDATE",
    [user.id],
  );
  const actor = users[0];
  if (
    !actor?.is_active ||
    actor.role !== role ||
    actor.assigned_location !== user.assignedLocation ||
    actor.assigned_location !== locationCode
  )
    throw new ApiError(
      403,
      "REQUEST_LOCATION_FORBIDDEN",
      "An active account assigned to this location is required.",
    );
  const [locations] = await connection.execute(
    "SELECT code, name, is_active FROM locations WHERE code = ? FOR SHARE",
    [actor.assigned_location],
  );
  if (!locations[0]?.is_active)
    throw new ApiError(
      403,
      "REQUEST_LOCATION_FORBIDDEN",
      "An active assigned location is required.",
    );
  return { actor, location: locations[0] };
}
async function previousOperation(connection, actor, requestId, kind, payload) {
  const hash = createHash("sha256")
    .update(JSON.stringify({ kind, ...payload }))
    .digest("hex");
  // The locked actor row serializes same-user operations. This first consistent
  // read starts after that lock; a missing-operation gap lock is unnecessary.
  const [rows] = await connection.execute(
    "SELECT operation_hash, kind, material_request_id FROM material_request_operations WHERE actor_id = ? AND request_key = ?",
    [actor.id, requestId],
  );
  if (rows[0] && (rows[0].operation_hash !== hash || rows[0].kind !== kind))
    throw new ApiError(
      409,
      "REQUEST_ID_CONFLICT",
      "This request ID was already used for different details.",
    );
  return { hash, old: rows[0] };
}
async function remember(connection, actorId, requestId, hash, kind, id) {
  await connection.execute(
    `INSERT INTO material_request_operations
 (actor_id, request_key, operation_hash, kind, material_request_id, created_at) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
    [actorId, requestId, hash, kind, id],
  );
}
export function materialRequestRoutes(db, security) {
  const router = Router();
  router.use(security.requireAuth);
  router.get("/", async (req, res) => {
    const form = parse(listSchema, req.query),
      values = [req.user.id];
    let where = scope;
    for (const [condition, value] of [
      ["r.status = ?", form.status !== "ALL" ? form.status : null],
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
    // Only the validated bounded integer, never raw query text, is used in LIMIT.
    const [rows] = await db.execute(
      `${selection} WHERE ${where} ORDER BY r.id DESC LIMIT ${form.limit + 1}`,
      values,
    );
    const hasMore = rows.length > form.limit,
      page = rows.slice(0, form.limit);
    res.json({
      success: true,
      requests: page.map(publicRequest),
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
    security.requireRole("PRODUCTION_MANAGER"),
    security.requireCsrf,
    async (req, res) => {
      const form = parse(createSchema, req.body);
      const result = await inTransaction(db, async (connection) => {
        const { actor, location } = await lockActor(
          connection,
          req.user,
          "PRODUCTION_MANAGER",
          form.locationCode,
        );
        const payload = {
          locationCode: location.code,
          materialCode: form.materialCode,
          quantity: decimal(thousandths(form.quantity)),
          requiredDate: form.requiredDate,
          reason: form.reason,
        };
        const op = await previousOperation(
          connection,
          actor,
          form.requestId,
          "CREATE",
          payload,
        );
        // Replay precedes the time-dependent date check; tomorrow's retry can recover today's commit.
        if (op.old)
          return {
            request: await readRequest(
              connection,
              actor.id,
              op.old.material_request_id,
              true,
            ),
            replayed: true,
          };
        const submittedDate = today();
        if (form.requiredDate < submittedDate)
          throw new ApiError(
            400,
            "REQUIRED_DATE_PAST",
            "Required date cannot be in the past.",
            { requiredDate: "Required date cannot be in the past." },
          );
        const [materials] = await connection.execute(
          "SELECT code, name, unit FROM materials WHERE code = ? FOR SHARE",
          [form.materialCode],
        );
        const material = materials[0];
        if (!material)
          throw new ApiError(
            400,
            "REQUEST_MATERIAL_NOT_FOUND",
            "Select an existing material.",
            { materialCode: "Select an existing material." },
          );
        const [insert] = await connection.execute(
          `INSERT INTO material_requests
    (requested_by, requested_by_name, location_code, location_name, material_code, material_name, quantity, unit, required_date, reason, submitted_date, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
          [
            actor.id,
            actor.full_name,
            location.code,
            location.name,
            material.code,
            material.name,
            payload.quantity,
            material.unit,
            form.requiredDate,
            form.reason,
            submittedDate,
          ],
        );
        await remember(
          connection,
          actor.id,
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
    security.requireRole("STORE_MANAGER"),
    security.requireCsrf,
    async (req, res) => {
      const id = parse(idSchema, req.params.id),
        form = parse(reviewSchema, req.body);
      const result = await inTransaction(db, async (connection) => {
        const { actor, location } = await lockActor(
          connection,
          req.user,
          "STORE_MANAGER",
          form.locationCode,
        );
        const op = await previousOperation(
          connection,
          actor,
          form.requestId,
          "REVIEW",
          {
            id,
            locationCode: location.code,
            status: form.status,
            version: form.version,
          },
        );
        if (op.old)
          return {
            request: await readRequest(
              connection,
              actor.id,
              op.old.material_request_id,
              true,
            ),
            replayed: true,
          };
        const [rows] = await connection.execute(
          "SELECT id, status, version FROM material_requests WHERE id = ? AND location_code = ? FOR UPDATE",
          [id, location.code],
        );
        const old = rows[0];
        if (!old)
          throw new ApiError(
            404,
            "REQUEST_NOT_FOUND",
            "Material request not found at your assigned location.",
          );
        if (old.status !== "PENDING")
          throw new ApiError(
            409,
            "REQUEST_ALREADY_REVIEWED",
            "This request has already been reviewed. Refresh to view the current decision.",
          );
        if (Number(old.version) !== form.version)
          throw new ApiError(
            409,
            "REQUEST_CHANGED",
            "This request changed. Refresh and reopen its details.",
          );
        // Approval is authorization only, preserving the existing UI flow. This route
        // never updates warehouse_stock, stock_transactions or the stock alert outbox.
        await connection.execute(
          `UPDATE material_requests SET status = ?, reviewed_by = ?, reviewed_by_name = ?,
    reviewed_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ? AND status = 'PENDING' AND version = ?`,
          [form.status, actor.id, actor.full_name, id, form.version],
        );
        await remember(
          connection,
          actor.id,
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
