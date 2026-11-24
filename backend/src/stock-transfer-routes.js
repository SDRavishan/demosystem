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
  publicStock,
} from "./stock-values.js";
import { applyStockChange } from "./stock-writer.js";
const uuid = z.string().uuid(),
  version = z.number().int().min(1).max(4294967295);
const available = z
  .number()
  .min(0)
  .max(999999999.999)
  .refine(
    (value) => /^(0|[1-9]\d*)(\.\d{1,3})?$/.test(String(value)),
    "Use at most three decimal places.",
  );
const sendSchema = z
  .object({
    requestId: uuid,
    fromLocationCode: codeSchema,
    toLocationCode: codeSchema,
    materialCode: codeSchema,
    quantity: quantitySchema,
    availableQuantity: available,
    stockVersion: version,
    reason: z.string().trim().min(1).max(500),
  })
  .strict()
  .refine((form) => form.fromLocationCode !== form.toLocationCode, {
    path: ["toLocationCode"],
    message: "Choose a different destination location.",
  });
const receiveSchema = z
  .object({
    requestId: uuid,
    locationCode: codeSchema,
    version,
    confirmFullQuantity: z
      .boolean()
      .refine(
        (value) => value === true,
        "Confirm that the full quantity arrived and was checked.",
      ),
  })
  .strict();
const issueSchema = z
  .object({
    requestId: uuid,
    locationCode: codeSchema,
    version,
    issueReason: z.string().trim().min(1).max(500),
  })
  .strict();
const idSchema = z
  .string()
  .regex(/^TRF-\d{6,10}$/)
  .transform((value) => Number(value.slice(4)))
  .refine((value) => value > 0 && value <= 4294967295, "Invalid transfer ID.");
const listSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(500).default(250),
    beforeId: z.coerce.number().int().min(1).max(4294967295).optional(),
    status: z
      .enum(["ALL", "IN_TRANSIT", "RECEIVED", "ISSUE_REPORTED"])
      .default("ALL"),
    direction: z.enum(["ALL", "INCOMING", "OUTGOING"]).default("ALL"),
    location: z.union([z.literal("ALL"), codeSchema]).optional(),
    search: z.string().trim().max(120).default(""),
    fromDate: z.union([z.literal(""), dateSchema]).optional(),
    toDate: z.union([z.literal(""), dateSchema]).optional(),
  })
  .strict()
  .refine(
    (form) => !form.fromDate || !form.toDate || form.fromDate <= form.toDate,
    { path: ["fromDate"], message: "Sent From cannot be later than Sent To." },
  );
const selection = `SELECT r.*, DATE_FORMAT(r.sent_date, '%Y-%m-%d') AS sent_day FROM stock_transfers r
 JOIN users viewer ON viewer.id = ? AND viewer.is_active = 1
 LEFT JOIN locations viewer_location ON viewer_location.code = viewer.assigned_location`;
const scope = `(viewer.role = 'ADMIN' OR (viewer.role = 'STORE_MANAGER' AND viewer_location.is_active = 1
 AND (r.from_location_code = viewer.assigned_location OR r.to_location_code = viewer.assigned_location)))`;
export function publicTransfer(row) {
  return {
    id: `TRF-${String(row.id).padStart(6, "0")}`,
    sequence: Number(row.id),
    fromLocationCode: row.from_location_code,
    fromLocationName: row.from_location_name,
    toLocationCode: row.to_location_code,
    toLocationName: row.to_location_name,
    materialCode: row.material_code,
    materialName: row.material_name,
    quantity: Number(row.quantity),
    unit: row.unit,
    stockVersion: Number(row.sent_stock_version),
    reason: row.reason,
    status: row.status,
    sentBy: row.sent_by,
    sentByName: row.sent_by_name,
    sentDate: row.sent_day,
    sentAt: row.sent_at,
    receivedBy: row.received_by ?? null,
    receivedByName: row.received_by_name ?? null,
    receivedAt: row.received_at ?? null,
    issueReason: row.issue_reason ?? "",
    issueReportedBy: row.issue_reported_by ?? null,
    issueReportedByName: row.issue_reported_by_name ?? null,
    issueReportedAt: row.issue_reported_at ?? null,
    issueResolvedAt:
      row.status === "RECEIVED" && row.issue_reported_at
        ? row.received_at
        : null,
    sentTransactionId: `TXN-${String(row.out_transaction_id).padStart(6, "0")}`,
    receivedTransactionId: row.in_transaction_id
      ? `TXN-${String(row.in_transaction_id).padStart(6, "0")}`
      : null,
    version: Number(row.version),
  };
}
async function readTransfer(connection, actorId, id, lock = false) {
  const [rows] = await connection.execute(
    `${selection} WHERE ${scope} AND r.id = ?${lock ? " FOR SHARE" : ""}`,
    [actorId, id],
  );
  if (!rows[0])
    throw new ApiError(
      404,
      "TRANSFER_NOT_FOUND",
      "Transfer not found or unavailable to this account.",
    );
  return publicTransfer(rows[0]);
}
async function lockStore(connection, user, locationCode) {
  const [rows] = await connection.execute(
    "SELECT id, full_name, role, assigned_location, is_active FROM users WHERE id = ? FOR UPDATE",
    [user.id],
  );
  const actor = rows[0];
  if (
    !actor?.is_active ||
    actor.role !== "STORE_MANAGER" ||
    actor.assigned_location !== user.assignedLocation ||
    actor.assigned_location !== locationCode
  )
    throw new ApiError(
      403,
      "TRANSFER_FORBIDDEN",
      "An active Store Manager assigned to this location is required.",
    );
  return actor;
}
async function locations(connection, from, to) {
  // Stable order for opposite-direction transfers. No destination stock is locked on send.
  const [rows] = await connection.execute(
    "SELECT code, name, is_active FROM locations WHERE code IN (?, ?) ORDER BY code FOR SHARE",
    [from, to],
  );
  return {
    source: rows.find((row) => row.code === from),
    destination: rows.find((row) => row.code === to),
  };
}
async function operation(connection, actor, key, kind, payload) {
  const hash = createHash("sha256")
    .update(JSON.stringify({ kind, ...payload }))
    .digest("hex");
  const [rows] = await connection.execute(
    "SELECT operation_hash, kind, transfer_id FROM stock_transfer_operations WHERE actor_id = ? AND request_key = ?",
    [actor.id, key],
  );
  if (rows[0] && (rows[0].kind !== kind || rows[0].operation_hash !== hash))
    throw new ApiError(
      409,
      "TRANSFER_ID_CONFLICT",
      "This operation ID was already used for different details.",
    );
  return { hash, old: rows[0] };
}
async function replay(connection, actor, id) {
  try {
    return {
      transfer: await readTransfer(connection, actor.id, id, true),
      replayed: true,
    };
  } catch (error) {
    if (error.code === "TRANSFER_NOT_FOUND")
      throw new ApiError(
        403,
        "TRANSFER_REPLAY_UNAVAILABLE",
        "The saved operation exists but cannot currently be viewed. Restore access or ask Admin to reconcile it.",
      );
    throw error;
  }
}
async function remember(connection, actor, key, hash, kind, id) {
  await connection.execute(
    `INSERT INTO stock_transfer_operations
 (actor_id, request_key, operation_hash, kind, transfer_id, created_at) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
    [actor.id, key, hash, kind, id],
  );
}
async function write(db, callback) {
  try {
    return await inTransaction(db, callback);
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY")
      throw new ApiError(
        409,
        "TRANSFER_CONFLICT",
        "A transfer or operation already exists. Refresh and reconcile before retrying.",
      );
    throw error;
  }
}
export function stockTransferRoutes(db, security) {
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
          "TRANSFER_STOCK_MISSING",
          "No stock record exists for this material at your assigned active location.",
        );
      res.json({ success: true, snapshot: publicStock(rows[0]) });
    },
  );
  router.get("/", async (req, res) => {
    const form = parse(listSchema, req.query),
      values = [req.user.id];
    let where = scope;
    if (req.user.role === "ADMIN" && form.direction !== "ALL")
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Admin direction must be All; use a location filter.",
      );
    if (
      req.user.role !== "ADMIN" &&
      form.location &&
      form.location !== "ALL" &&
      form.location !== req.user.assignedLocation
    )
      throw new ApiError(
        403,
        "TRANSFER_FORBIDDEN",
        "Only transfers involving your assigned location are available.",
      );
    if (form.direction !== "ALL")
      where +=
        form.direction === "INCOMING"
          ? " AND r.to_location_code = viewer.assigned_location"
          : " AND r.from_location_code = viewer.assigned_location";
    if (form.location && form.location !== "ALL") {
      where += " AND (r.from_location_code = ? OR r.to_location_code = ?)";
      values.push(form.location, form.location);
    }
    for (const [condition, value] of [
      ["r.status = ?", form.status !== "ALL" ? form.status : null],
      ["r.sent_date >= ?", form.fromDate || null],
      ["r.sent_date <= ?", form.toDate || null],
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
      transfers: page.map(publicTransfer),
      hasMore,
      nextBeforeId: hasMore ? Number(page.at(-1).id) : null,
    });
  });
  router.get("/:id", async (req, res) => {
    const id = parse(idSchema, req.params.id);
    res.json({
      success: true,
      transfer: await readTransfer(db, req.user.id, id),
    });
  });
  router.post(
    "/",
    security.requireRole("STORE_MANAGER"),
    security.requireCsrf,
    async (req, res) => {
      const form = parse(sendSchema, req.body);
      const result = await write(db, async (connection) => {
        const actor = await lockStore(
          connection,
          req.user,
          form.fromLocationCode,
        );
        const payload = {
          fromLocationCode: form.fromLocationCode,
          toLocationCode: form.toLocationCode,
          materialCode: form.materialCode,
          quantity: decimal(thousandths(form.quantity)),
          availableQuantity: decimal(thousandths(form.availableQuantity)),
          stockVersion: form.stockVersion,
          reason: form.reason,
        };
        const op = await operation(
          connection,
          actor,
          form.requestId,
          "SEND",
          payload,
        );
        if (op.old) return replay(connection, actor, op.old.transfer_id);
        const { source, destination } = await locations(
          connection,
          actor.assigned_location,
          form.toLocationCode,
        );
        if (!source?.is_active || !destination?.is_active)
          throw new ApiError(
            409,
            "TRANSFER_LOCATION_UNAVAILABLE",
            "Choose different active source and destination locations.",
          );
        const [materials] = await connection.execute(
          "SELECT code, name, unit, minimum_stock FROM materials WHERE code = ? FOR SHARE",
          [form.materialCode],
        );
        const material = materials[0];
        const [stocks] = await connection.execute(
          "SELECT quantity, version, low_alert_open FROM warehouse_stock WHERE location_code = ? AND material_code = ? FOR UPDATE",
          [source.code, form.materialCode],
        );
        const stock = stocks[0];
        if (!material || !stock)
          throw new ApiError(
            409,
            "TRANSFER_STOCK_MISSING",
            "An existing material and source stock record are required.",
          );
        if (
          Number(stock.version) !== form.stockVersion ||
          thousandths(stock.quantity) !== thousandths(form.availableQuantity)
        )
          throw new ApiError(
            409,
            "TRANSFER_STOCK_CHANGED",
            "Source stock changed. Reload availability and review the transfer quantity before sending again.",
          );
        const next = thousandths(stock.quantity) - thousandths(form.quantity);
        if (next < 0)
          throw new ApiError(
            409,
            "INSUFFICIENT_STOCK",
            "Transfer quantity exceeds available source stock.",
          );
        const sentDate = today(),
          movement = await applyStockChange(connection, {
            actor,
            material,
            old: stock,
            locationCode: source.code,
            type: "TRANSFER_OUT",
            date: sentDate,
            next,
            notes: `Transfer sent to ${destination.code}. Full reason is recorded in the linked transfer.`,
          });
        const [insert] = await connection.execute(
          `INSERT INTO stock_transfers
    (from_location_code, from_location_name, to_location_code, to_location_name, material_code, material_name, unit, quantity,
    sent_stock_version, reason, sent_by, sent_by_name, sent_date, sent_at, out_transaction_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), ?)`,
          [
            source.code,
            source.name,
            destination.code,
            destination.name,
            material.code,
            material.name,
            material.unit,
            payload.quantity,
            Number(form.stockVersion),
            form.reason,
            actor.id,
            actor.full_name,
            sentDate,
            movement.transaction.sequence,
          ],
        );
        await remember(
          connection,
          actor,
          form.requestId,
          op.hash,
          "SEND",
          insert.insertId,
        );
        return {
          transfer: await readTransfer(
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
  async function incoming(req, res, kind) {
    const id = parse(idSchema, req.params.id),
      form = parse(kind === "RECEIVE" ? receiveSchema : issueSchema, req.body);
    const result = await write(db, async (connection) => {
      const actor = await lockStore(connection, req.user, form.locationCode);
      const payload =
        kind === "RECEIVE"
          ? {
              id,
              locationCode: form.locationCode,
              version: form.version,
              confirmFullQuantity: form.confirmFullQuantity,
            }
          : {
              id,
              locationCode: form.locationCode,
              version: form.version,
              issueReason: form.issueReason,
            };
      const op = await operation(
        connection,
        actor,
        form.requestId,
        kind,
        payload,
      );
      if (op.old) return replay(connection, actor, op.old.transfer_id);
      const [keys] = await connection.execute(
        "SELECT id, from_location_code, to_location_code, material_code FROM stock_transfers WHERE id = ? AND to_location_code = ?",
        [id, actor.assigned_location],
      );
      if (!keys[0])
        throw new ApiError(
          404,
          "TRANSFER_NOT_FOUND",
          "Incoming transfer not found at your assigned location.",
        );
      const { destination } = await locations(
        connection,
        keys[0].from_location_code,
        keys[0].to_location_code,
      );
      if (!destination?.is_active)
        throw new ApiError(
          409,
          "TRANSFER_LOCATION_UNAVAILABLE",
          "An active destination location is required.",
        );
      let material, stock;
      if (kind === "RECEIVE") {
        const [materials] = await connection.execute(
          "SELECT code, name, unit, minimum_stock FROM materials WHERE code = ? FOR SHARE",
          [keys[0].material_code],
        );
        material = materials[0];
        if (!material)
          throw new ApiError(
            409,
            "TRANSFER_MATERIAL_UNAVAILABLE",
            "The transferred material is unavailable.",
          );
        await connection.execute(
          `INSERT INTO warehouse_stock (location_code, material_code, quantity, version, low_alert_open)
     VALUES (?, ?, 0, 0, 0) ON DUPLICATE KEY UPDATE quantity = warehouse_stock.quantity`,
          [destination.code, material.code],
        );
        const [stocks] = await connection.execute(
          "SELECT quantity, version, low_alert_open FROM warehouse_stock WHERE location_code = ? AND material_code = ? FOR UPDATE",
          [destination.code, material.code],
        );
        stock = stocks[0];
      }
      // Receive locks material/stock before the transfer. Issue reporting never takes a stock lock.
      const [rows] = await connection.execute(
        "SELECT * FROM stock_transfers WHERE id = ? AND to_location_code = ? FOR UPDATE",
        [id, actor.assigned_location],
      );
      const old = rows[0];
      if (!old)
        throw new ApiError(
          404,
          "TRANSFER_NOT_FOUND",
          "Incoming transfer not found at your assigned location.",
        );
      if (old.status === "RECEIVED")
        throw new ApiError(
          409,
          "TRANSFER_ALREADY_RECEIVED",
          "This transfer was already received. Refresh to view its receipt.",
        );
      if (Number(old.version) !== form.version)
        throw new ApiError(
          409,
          "TRANSFER_CHANGED",
          "This transfer changed. Refresh and reopen its details before continuing.",
        );
      if (Number(old.version) >= 4294967295)
        throw new ApiError(
          409,
          "TRANSFER_VERSION_LIMIT",
          "Transfer version limit reached. Contact the administrator.",
        );
      if (kind === "ISSUE") {
        if (old.status === "ISSUE_REPORTED")
          throw new ApiError(
            409,
            "TRANSFER_ISSUE_ALREADY_REPORTED",
            "An issue was already reported. Resolve it before confirming full receipt.",
          );
        const [updated] = await connection.execute(
          `UPDATE stock_transfers SET status = 'ISSUE_REPORTED', issue_reason = ?, issue_reported_by = ?,
     issue_reported_by_name = ?, issue_reported_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ? AND status = 'IN_TRANSIT' AND version = ?`,
          [form.issueReason, actor.id, actor.full_name, id, form.version],
        );
        if (updated.affectedRows !== 1)
          throw new ApiError(
            409,
            "TRANSFER_CHANGED",
            "This transfer changed. Refresh and reopen its details.",
          );
      } else {
        if (material.unit !== old.unit)
          throw new ApiError(
            409,
            "TRANSFER_UNIT_CHANGED",
            "The material unit changed. Report or resolve the issue before receiving.",
          );
        const movement = await applyStockChange(connection, {
          actor,
          material,
          old: stock,
          locationCode: destination.code,
          type: "TRANSFER_IN",
          date: today(),
          next: thousandths(stock.quantity) + thousandths(old.quantity),
          notes: `Confirmed full receipt of TRF-${String(id).padStart(6, "0")}. Full reason is recorded in the linked transfer.`,
        });
        const [updated] = await connection.execute(
          `UPDATE stock_transfers SET status = 'RECEIVED', received_by = ?, received_by_name = ?, received_at = UTC_TIMESTAMP(3),
     in_transaction_id = ?, version = version + 1 WHERE id = ? AND status IN ('IN_TRANSIT','ISSUE_REPORTED') AND version = ?`,
          [
            actor.id,
            actor.full_name,
            movement.transaction.sequence,
            id,
            form.version,
          ],
        );
        if (updated.affectedRows !== 1)
          throw new ApiError(
            409,
            "TRANSFER_CHANGED",
            "This transfer changed. Refresh and reopen its details.",
          );
      }
      await remember(connection, actor, form.requestId, op.hash, kind, id);
      return {
        transfer: await readTransfer(connection, actor.id, id, true),
        replayed: false,
      };
    });
    res.json({ success: true, ...result });
  }
  router.put(
    "/:id/receive",
    security.requireRole("STORE_MANAGER"),
    security.requireCsrf,
    (req, res) => incoming(req, res, "RECEIVE"),
  );
  router.put(
    "/:id/issue",
    security.requireRole("STORE_MANAGER"),
    security.requireCsrf,
    (req, res) => incoming(req, res, "ISSUE"),
  );
  return router;
}