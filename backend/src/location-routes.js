import { Router } from "express";
import { z } from "zod";
import { ApiError, parse } from "./errors.js";
import { inTransaction } from "./db.js";

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(20)
  .regex(
    /^[A-Z0-9][A-Z0-9_-]*$/,
    "Use letters, numbers, hyphens or underscores for the location code.",
  );
const details = {
  name: z.string().trim().min(1, "Location name is required.").max(120),
  contactNumber: z
    .string()
    .transform((value) => value.replace(/\s/g, ""))
    .pipe(
      z.string().regex(/^0\d{9}$/, "Enter a valid 10-digit contact number."),
    ),
};
const versionSchema = z.number().int().min(1).max(4294967294);
const createSchema = z.object({ code: codeSchema, ...details }).strict();
const updateSchema = z.object({ ...details, version: versionSchema }).strict();
const statusSchema = z
  .object({ isActive: z.boolean(), version: versionSchema })
  .strict();
const columns = "code, name, contact_number, is_active, version";

function publicLocation(row) {
  return {
    code: row.code,
    name: row.name,
    contactNumber: row.contact_number ?? "",
    isActive: Boolean(row.is_active),
    version: Number(row.version),
  };
}

// Match user-routes.js lock ordering: active admins, then the target location.
// User assignment and location status changes therefore cannot pass each other.
async function lockAdministrator(connection, actorId) {
  const [admins] = await connection.execute(`
    SELECT id FROM users WHERE role = 'ADMIN' AND is_active = 1 ORDER BY id FOR UPDATE`);
  if (!admins.some((admin) => admin.id === actorId)) {
    throw new ApiError(403, "FORBIDDEN", "Administrator access is required.");
  }
}

async function findLocation(connection, code, lock = false) {
  const [rows] = await connection.execute(
    `SELECT ${columns} FROM locations WHERE code = ?${lock ? " FOR UPDATE" : ""}`,
    [code],
  );
  if (!rows[0])
    throw new ApiError(404, "NOT_FOUND", "Storage location not found.");
  return rows[0];
}

function checkVersion(row, expected) {
  if (Number(row.version) !== expected) {
    throw new ApiError(
      409,
      "LOCATION_CHANGED",
      "This location changed. Refresh the list, reopen the form and try again.",
    );
  }
}

async function checkName(connection, name, code) {
  const [duplicates] = await connection.execute(
    "SELECT code FROM locations WHERE name = ? AND code <> ? LIMIT 1",
    [name, code],
  );
  if (duplicates.length)
    throw new ApiError(
      409,
      "DUPLICATE_LOCATION",
      "This location name already exists.",
      { name: "This location name already exists." },
    );
}

async function writeLocation(db, operation) {
  try {
    return await inTransaction(db, operation);
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY")
      throw new ApiError(
        409,
        "DUPLICATE_LOCATION",
        "This location code or name already exists.",
      );
    throw error;
  }
}

export function locationRoutes(
  db,
  security,
  { verifyLocationCanDeactivate = null } = {},
) {
  const router = Router();
  router.use(security.requireAuth);

  router.get("/", async (req, res) => {
    let where = "";
    const parameters = [];
    if (req.user.role === "STORE_MANAGER") {
      // Active directory for transfer destinations; this grants no stock access.
      where = " WHERE is_active = 1";
    } else if (req.user.role === "PRODUCTION_MANAGER") {
      where = " WHERE is_active = 1 AND code = ?";
      parameters.push(req.user.assignedLocation);
    } else if (req.user.role !== "ADMIN") {
      throw new ApiError(403, "FORBIDDEN", "Access denied.");
    }
    const [rows] = await db.execute(
      `SELECT ${columns} FROM locations${where} ORDER BY code`,
      parameters,
    );
    res.json({
      success: true,
      locations: rows.map(publicLocation),
      deactivationAvailable:
        req.user.role === "ADMIN" &&
        typeof verifyLocationCanDeactivate === "function",
    });
  });

  router.post(
    "/",
    security.requireRole("ADMIN"),
    security.requireCsrf,
    async (req, res) => {
      const form = parse(createSchema, req.body);
      const location = await writeLocation(db, async (connection) => {
        await lockAdministrator(connection, req.user.id);
        const [existing] = await connection.execute(
          "SELECT code FROM locations WHERE code = ?",
          [form.code],
        );
        if (existing.length)
          throw new ApiError(
            409,
            "DUPLICATE_LOCATION",
            "This location code already exists, including inactive locations.",
            { code: "This location code already exists." },
          );
        await checkName(connection, form.name, form.code);
        await connection.execute(
          "INSERT INTO locations (code, name, contact_number, is_active, version) VALUES (?, ?, ?, 1, 1)",
          [form.code, form.name, form.contactNumber],
        );
        return publicLocation(await findLocation(connection, form.code));
      });
      res.status(201).json({ success: true, location });
    },
  );

  router.put(
    "/:code",
    security.requireRole("ADMIN"),
    security.requireCsrf,
    async (req, res) => {
      const code = parse(codeSchema, req.params.code);
      const form = parse(updateSchema, req.body);
      const location = await writeLocation(db, async (connection) => {
        await lockAdministrator(connection, req.user.id);
        const old = await findLocation(connection, code, true);
        checkVersion(old, form.version);
        await checkName(connection, form.name, code);
        await connection.execute(
          "UPDATE locations SET name = ?, contact_number = ?, version = version + 1 WHERE code = ? AND version = ?",
          [form.name, form.contactNumber, code, form.version],
        );
        return publicLocation(await findLocation(connection, code));
      });
      res.json({ success: true, location });
    },
  );

  router.put(
    "/:code/status",
    security.requireRole("ADMIN"),
    security.requireCsrf,
    async (req, res) => {
      const code = parse(codeSchema, req.params.code);
      const form = parse(statusSchema, req.body);
      const location = await writeLocation(db, async (connection) => {
        await lockAdministrator(connection, req.user.id);
        const old = await findLocation(connection, code, true);
        checkVersion(old, form.version);
        if (Boolean(old.is_active) === form.isActive)
          return publicLocation(old);
        if (!form.isActive) {
          const [assigned] = await connection.execute(
            "SELECT id FROM users WHERE assigned_location = ? AND is_active = 1 LIMIT 1 FOR UPDATE",
            [code],
          );
          if (assigned.length)
            throw new ApiError(
              409,
              "LOCATION_HAS_USERS",
              "Reassign or deactivate the active users assigned to this location first.",
            );
          // Fail closed while inventory is still browser/localStorage data.
          // A future stock module must check stock + open requests/transfers using
          // THIS connection while the location row remains locked. Never trust
          // a browser-supplied quantity, flag, or an empty not-yet-migrated table.
          if (typeof verifyLocationCanDeactivate !== "function")
            throw new ApiError(
              409,
              "STOCK_CHECK_UNAVAILABLE",
              "Stock availability cannot be verified. This location cannot be deactivated right now.",
            );
          const verified = await verifyLocationCanDeactivate(connection, code);
          if (verified !== true)
            throw new ApiError(
              409,
              "STOCK_CHECK_UNAVAILABLE",
              "Stock availability cannot be verified. This location cannot be deactivated right now.",
            );
        }
        await connection.execute(
          "UPDATE locations SET is_active = ?, version = version + 1 WHERE code = ? AND version = ?",
          [form.isActive, code, form.version],
        );
        return publicLocation(await findLocation(connection, code));
      });
      res.json({ success: true, location });
    },
  );
  return router;
}
