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
  thousandths,
  decimal,
  publicStock,
  publicTransaction,
} from "./stock-values.js";

const movementSchema = z
  .object({
    requestId: z.string().uuid(),
    type: z.enum(["STOCK_IN", "STOCK_OUT"]),
    materialCode: codeSchema,
    locationCode: codeSchema,
    quantity: quantitySchema,
    date: dateSchema.refine(
      (value) => value <= today(),
      "Future dates are not allowed.",
    ),
    notes: z.string().trim().max(200).default(""),
  })
  .strict();
const optionalDate = z.union([z.literal(""), dateSchema]).optional();
const historySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(500).default(250),
    beforeId: z.coerce.number().int().min(1).max(4294967295).optional(),
    fromDate: optionalDate,
    toDate: optionalDate,
    location: z.union([z.literal("ALL"), codeSchema]).optional(),
    type: z
      .enum([
        "ALL",
        "STOCK_IN",
        "STOCK_OUT",
        "ADJUSTMENT",
        "TRANSFER_OUT",
        "TRANSFER_IN",
      ])
      .default("ALL"),
  })
  .strict()
  .refine(
    (form) => !form.fromDate || !form.toDate || form.fromDate <= form.toDate,
    {
      path: ["fromDate"],
      message: "From Date cannot be later than To Date.",
    },
  );
function locationFilter(user, requested) {
  if (
    user.role !== "ADMIN" &&
    requested &&
    requested !== "ALL" &&
    requested !== user.assignedLocation
  )
    throw new ApiError(
      403,
      "LOCATION_FORBIDDEN",
      "Only your assigned location is available.",
    );
}
const stockSelection = `SELECT s.location_code, s.material_code, s.quantity, s.version,
  m.name AS material_name, m.unit, m.minimum_stock, c.name AS category_name, l.name AS location_name
  FROM warehouse_stock s JOIN materials m ON m.code = s.material_code
  JOIN categories c ON c.code = m.category_code JOIN locations l ON l.code = s.location_code
  JOIN users actor ON actor.id = ? AND actor.is_active = 1`;
const stockScope = `(actor.role = 'ADMIN' OR (actor.role IN ('STORE_MANAGER','PRODUCTION_MANAGER')
  AND actor.assigned_location = s.location_code AND l.is_active = 1))`;
const historySelection = `SELECT t.*, DATE_FORMAT(t.transaction_date, '%Y-%m-%d') AS date
  FROM stock_transactions t JOIN locations l ON l.code = t.location_code
  JOIN users actor ON actor.id = ? AND actor.is_active = 1`;
const historyScope = `(actor.role = 'ADMIN' OR (actor.role = 'STORE_MANAGER'
  AND actor.assigned_location = t.location_code AND l.is_active = 1))`;

// No side effects outside MySQL inside this callback; db.js can retry deadlocks.
export async function recordMovement(db, actorAtAuthentication, form) {
  return inTransaction(db, async (connection) => {
    const [people] = await connection.execute(
      "SELECT id, full_name, role, assigned_location, is_active FROM users WHERE id = ? FOR UPDATE",
      [actorAtAuthentication.id],
    );
    const actor = people[0];
    if (
      !actor?.is_active ||
      actor.role !== "STORE_MANAGER" ||
      actor.assigned_location !== form.locationCode ||
      actor.assigned_location !== actorAtAuthentication.assignedLocation
    )
      throw new ApiError(
        403,
        "LOCATION_FORBIDDEN",
        "Stock changes require a Store Manager assigned to this location.",
      );
    const [places] = await connection.execute(
      "SELECT code, name, is_active FROM locations WHERE code = ? FOR SHARE",
      [actor.assigned_location],
    );
    if (!places[0]?.is_active)
      throw new ApiError(
        403,
        "LOCATION_FORBIDDEN",
        "An active assigned location is required.",
      );
    const payload = {
      type: form.type,
      materialCode: form.materialCode,
      locationCode: form.locationCode,
      quantity: decimal(thousandths(form.quantity)),
      date: form.date,
      notes: form.notes,
    };
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");
    // Actor lock serializes retries for this user, including when no operation row exists yet.
    // This is the first consistent read after that lock: no missing-key gap lock is needed.
    const [operations] = await connection.execute(
      "SELECT request_hash, response_json FROM stock_operations WHERE actor_id = ? AND request_key = ?",
      [actor.id, form.requestId],
    );
    if (operations[0]) {
      if (operations[0].request_hash !== fingerprint)
        throw new ApiError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "This request ID was already used for different details.",
        );
      const saved =
        typeof operations[0].response_json === "string"
          ? JSON.parse(operations[0].response_json)
          : operations[0].response_json;
      return { ...saved, replayed: true };
    }
    const [materials] = await connection.execute(
      "SELECT code, name, unit, minimum_stock FROM materials WHERE code = ? FOR SHARE",
      [form.materialCode],
    );
    const material = materials[0];
    if (!material)
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Select an existing material.",
        { materialCode: "Select an existing material." },
      );
    // First receipt and later changes use the same unique stock row and exclusive lock.
    await connection.execute(
      `INSERT INTO warehouse_stock (location_code, material_code, quantity, version, low_alert_open)
      VALUES (?, ?, 0, 0, 0) ON DUPLICATE KEY UPDATE quantity = warehouse_stock.quantity`,
      [form.locationCode, material.code],
    );
    const [stocks] = await connection.execute(
      "SELECT quantity, version, low_alert_open FROM warehouse_stock WHERE location_code = ? AND material_code = ? FOR UPDATE",
      [form.locationCode, material.code],
    );
    const old = stocks[0];
    const previous = thousandths(old.quantity),
      amount = thousandths(form.quantity),
      minimum = thousandths(material.minimum_stock);
    const next =
      form.type === "STOCK_IN" ? previous + amount : previous - amount;
    if (next < 0)
      throw new ApiError(
        409,
        "INSUFFICIENT_STOCK",
        `Insufficient stock. Available: ${Number(old.quantity)} ${material.unit}.`,
      );
    if (next > 999999999999)
      throw new ApiError(
        409,
        "STOCK_LIMIT",
        "The resulting quantity exceeds the supported stock limit.",
      );
    if (Number(old.version) >= 4294967295)
      throw new ApiError(
        409,
        "STOCK_VERSION_LIMIT",
        "Stock version limit reached. Contact the administrator.",
      );
    const low = next < minimum;
    // Equality is Warning, and rearms a later Low episode. First below-minimum receipt also qualifies.
    const queueAlert = low && (!old.low_alert_open || previous >= minimum);
    await connection.execute(
      "UPDATE warehouse_stock SET quantity = ?, version = version + 1, low_alert_open = ? WHERE location_code = ? AND material_code = ?",
      [decimal(next), low, form.locationCode, material.code],
    );
    const [insert] = await connection.execute(
      `INSERT INTO stock_transactions
      (transaction_date, type, location_code, material_code, material_name, quantity, unit,
       previous_quantity, new_quantity, performed_by, performed_by_name, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        form.date,
        form.type,
        form.locationCode,
        material.code,
        material.name,
        decimal(amount),
        material.unit,
        decimal(previous),
        decimal(next),
        actor.id,
        actor.full_name,
        form.notes,
      ],
    );
    const transaction = publicTransaction({
      id: insert.insertId,
      date: form.date,
      type: form.type,
      location_code: form.locationCode,
      material_code: material.code,
      material_name: material.name,
      quantity: decimal(amount),
      unit: material.unit,
      previous_quantity: decimal(previous),
      new_quantity: decimal(next),
      performed_by: actor.id,
      performed_by_name: actor.full_name,
      notes: form.notes,
      created_at: new Date().toISOString(),
    });
    if (queueAlert)
      await connection.execute(
        "INSERT INTO stock_alert_outbox (transaction_id, payload_json) VALUES (?, ?)",
        [
          insert.insertId,
          JSON.stringify({
            event: "LOW_STOCK",
            locationCode: form.locationCode,
            materialCode: material.code,
            materialName: material.name,
            quantity: Number(decimal(next)),
            minimumStock: Number(material.minimum_stock),
            unit: material.unit,
            transactionId: transaction.id,
          }),
        ],
      );
    const result = {
      transaction,
      previousQuantity: Number(decimal(previous)),
      newQuantity: Number(decimal(next)),
      alertQueued: queueAlert,
    };
    await connection.execute(
      "INSERT INTO stock_operations (actor_id, request_key, request_hash, response_json) VALUES (?, ?, ?, ?)",
      [actor.id, form.requestId, fingerprint, JSON.stringify(result)],
    );
    return { ...result, replayed: false };
  });
}

export function stockRoutes(db, security) {
  const router = Router();
  router.use(security.requireAuth);
  router.get("/", async (req, res) => {
    const query = parse(
      z
        .object({
          location: z.union([z.literal("ALL"), codeSchema]).optional(),
        })
        .strict(),
      req.query,
    );
    locationFilter(req.user, query.location);
    const values = [req.user.id];
    let where = stockScope;
    if (query.location && query.location !== "ALL") {
      where += " AND s.location_code = ?";
      values.push(query.location);
    }
    const [rows] = await db.execute(
      `${stockSelection} WHERE ${where} ORDER BY s.location_code, s.material_code`,
      values,
    );
    res.json({ success: true, stock: rows.map(publicStock) });
  });
  router.post(
    "/movements",
    security.requireRole("STORE_MANAGER"),
    security.requireCsrf,
    async (req, res) => {
      const form = parse(movementSchema, req.body);
      const result = await recordMovement(db, req.user, form);
      res
        .status(result.replayed ? 200 : 201)
        .json({ success: true, ...result });
    },
  );
  return router;
}
export function transactionRoutes(db, security) {
  const router = Router();
  router.use(
    security.requireAuth,
    security.requireRole("ADMIN", "STORE_MANAGER"),
  );
  router.get("/", async (req, res) => {
    const form = parse(historySchema, req.query);
    locationFilter(req.user, form.location);
    const values = [req.user.id];
    let where = historyScope;
    for (const [condition, value] of [
      [
        "t.location_code = ?",
        form.location && form.location !== "ALL" ? form.location : null,
      ],
      ["t.transaction_date >= ?", form.fromDate || null],
      ["t.transaction_date <= ?", form.toDate || null],
      ["t.type = ?", form.type !== "ALL" ? form.type : null],
      ["t.id < ?", form.beforeId ?? null],
    ])
      if (value !== null) {
        where += ` AND ${condition}`;
        values.push(value);
      }
    // Only this validated integer (1..500), never raw user text, is interpolated for LIMIT.
    const [rows] = await db.execute(
      `${historySelection} WHERE ${where} ORDER BY t.id DESC LIMIT ${form.limit + 1}`,
      values,
    );
    const hasMore = rows.length > form.limit;
    const page = rows.slice(0, form.limit);
    res.json({
      success: true,
      transactions: page.map(publicTransaction),
      hasMore,
      nextBeforeId: hasMore ? Number(page.at(-1).id) : null,
    });
  });
  return router;
}
