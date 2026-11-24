import { Router } from "express";
import { z } from "zod";
import { ApiError, parse } from "./errors.js";
import { inTransaction } from "./db.js";
import { CATALOG_WRITERS, lockCatalogWriter } from "./catalog-security.js";

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(20)
  .regex(
    /^[A-Z0-9][A-Z0-9_-]*$/,
    "Use letters, numbers, hyphens or underscores for the code.",
  );
const details = {
  name: z.string().trim().min(1, "Material name is required.").max(120),
  categoryCode: codeSchema,
  unit: z.enum(["m", "pcs", "rolls", "kg", "litres"]),
  minimumStock: z
    .number()
    .gt(0, "Minimum stock must be greater than zero.")
    .max(999999999.999)
    .refine(
      (value) => /^(0|[1-9]\d*)(\.\d{1,3})?$/.test(String(value)),
      "Use at most three decimal places.",
    ),
};
const versionSchema = z.number().int().min(1).max(4294967294);
const createSchema = z.object({ code: codeSchema, ...details }).strict();
const updateSchema = z.object({ ...details, version: versionSchema }).strict();
const deleteSchema = z.object({ version: versionSchema }).strict();
const selection = `SELECT m.code, m.name, m.category_code, m.unit, m.minimum_stock, m.version,
  c.name AS category_name FROM materials m JOIN categories c ON c.code = m.category_code`;

function publicMaterial(row) {
  return {
    code: row.code,
    name: row.name,
    categoryCode: row.category_code,
    category: row.category_name,
    unit: row.unit,
    minimumStock: Number(row.minimum_stock),
    version: Number(row.version),
    isActive: true,
  };
}
async function readMaterial(connection, code, lock = false) {
  if (lock) {
    const [rows] = await connection.execute(
      "SELECT code, unit, version FROM materials WHERE code = ? FOR UPDATE",
      [code],
    );
    if (!rows[0]) throw new ApiError(404, "NOT_FOUND", "Material not found.");
    return rows[0];
  }
  const [rows] = await connection.execute(`${selection} WHERE m.code = ?`, [
    code,
  ]);
  if (!rows[0]) throw new ApiError(404, "NOT_FOUND", "Material not found.");
  return rows[0];
}
async function readCategory(connection, code) {
  const [rows] = await connection.execute(
    "SELECT code, default_unit FROM categories WHERE code = ? FOR SHARE",
    [code],
  );
  if (!rows[0])
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Select an existing category.",
      {
        categoryCode: "Select an existing category.",
      },
    );
  return rows[0];
}
function checkVersion(row, expected) {
  if (Number(row.version) !== expected)
    throw new ApiError(
      409,
      "MATERIAL_CHANGED",
      "This material changed. Refresh the list, reopen the form and try again.",
    );
}
async function writeMaterial(db, operation) {
  try {
    return await inTransaction(db, operation);
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY")
      throw new ApiError(
        409,
        "DUPLICATE_MATERIAL",
        "This material code already exists.",
        { code: "This material code already exists." },
      );
    if (error.code === "ER_NO_REFERENCED_ROW_2")
      throw new ApiError(
        409,
        "CATEGORY_CHANGED",
        "The selected category is no longer available. Refresh and try again.",
      );
    if (error.code === "ER_ROW_IS_REFERENCED_2")
      throw new ApiError(
        409,
        "MATERIAL_IN_USE",
        "This material is referenced by stock or history and cannot be deleted.",
      );
    throw error;
  }
}

// The materials table is authoritative for category membership after migration 005.
// Called from Category DELETE with the category row already locked.
export async function verifyCategoryUnused(connection, categoryCode) {
  const [rows] = await connection.execute(
    "SELECT code FROM materials WHERE category_code = ? LIMIT 1 FOR UPDATE",
    [categoryCode],
  );
  if (rows.length)
    throw new ApiError(
      409,
      "CATEGORY_IN_USE",
      "One or more materials use this category. Reassign them before deleting it.",
    );
  return true;
}

export function materialRoutes(
  db,
  security,
  { verifyMaterialCanDelete = null } = {},
) {
  const router = Router();
  router.use(security.requireAuth);
  router.get("/", async (req, res) => {
    const [rows] = await db.execute(`${selection} ORDER BY m.code`);
    res.json({
      success: true,
      materials: rows.map(publicMaterial),
      deletionAvailable:
        CATALOG_WRITERS.includes(req.user.role) &&
        typeof verifyMaterialCanDelete === "function",
    });
  });
  router.post(
    "/",
    security.requireRole(...CATALOG_WRITERS),
    security.requireCsrf,
    async (req, res) => {
      const form = parse(createSchema, req.body);
      const material = await writeMaterial(db, async (connection) => {
        await lockCatalogWriter(connection, req.user.id);
        const category = await readCategory(connection, form.categoryCode);
        if (category.default_unit !== form.unit)
          throw new ApiError(
            409,
            "CATEGORY_CHANGED",
            "The category default unit changed. Refresh, select the category again and recheck the minimum stock.",
          );
        await connection.execute(
          "INSERT INTO materials (code, name, category_code, unit, minimum_stock, version) VALUES (?, ?, ?, ?, ?, 1)",
          [
            form.code,
            form.name,
            category.code,
            category.default_unit,
            form.minimumStock,
          ],
        );
        return publicMaterial(await readMaterial(connection, form.code));
      });
      res.status(201).json({ success: true, material });
    },
  );
  router.put(
    "/:code",
    security.requireRole(...CATALOG_WRITERS),
    security.requireCsrf,
    async (req, res) => {
      const code = parse(codeSchema, req.params.code);
      const form = parse(updateSchema, req.body);
      const material = await writeMaterial(db, async (connection) => {
        await lockCatalogWriter(connection, req.user.id);
        const old = await readMaterial(connection, code, true);
        checkVersion(old, form.version);
        if (form.unit !== old.unit)
          throw new ApiError(
            409,
            "UNIT_CHANGE_REJECTED",
            "A material's unit cannot be changed after creation. Create a separate material for a different unit.",
            { unit: "Keep the existing material unit." },
          );
        const category = await readCategory(connection, form.categoryCode);
        await connection.execute(
          "UPDATE materials SET name = ?, category_code = ?, minimum_stock = ?, version = version + 1 WHERE code = ? AND version = ?",
          [form.name, category.code, form.minimumStock, code, form.version],
        );
        return publicMaterial(await readMaterial(connection, code));
      });
      res.json({ success: true, material });
    },
  );
  router.delete(
    "/:code",
    security.requireRole(...CATALOG_WRITERS),
    security.requireCsrf,
    async (req, res) => {
      const code = parse(codeSchema, req.params.code);
      const form = parse(deleteSchema, req.body);
      await writeMaterial(db, async (connection) => {
        await lockCatalogWriter(connection, req.user.id);
        const old = await readMaterial(connection, code, true);
        checkVersion(old, form.version);
        // Stock/requests/transfers/history are still browser state. Fail closed.
        if (
          typeof verifyMaterialCanDelete !== "function" ||
          (await verifyMaterialCanDelete(connection, code)) !== true
        )
          throw new ApiError(
            409,
            "MATERIAL_USAGE_UNAVAILABLE",
            "Stock and history usage cannot be verified. This material cannot be deleted right now.",
          );
        await connection.execute(
          "DELETE FROM materials WHERE code = ? AND version = ?",
          [code, form.version],
        );
      });
      res.json({ success: true });
    },
  );
  return router;
}
