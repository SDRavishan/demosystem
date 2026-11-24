import { Router } from "express";
import { z } from "zod";
import { ApiError, parse } from "./errors.js";
import { inTransaction } from "./db.js";

import {
  CATALOG_WRITERS as WRITERS,
  lockCatalogWriter as lockWriter,
} from "./catalog-security.js";
const UNITS = ["m", "pcs", "rolls", "kg", "litres"];
const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(20)
  .regex(
    /^[A-Z0-9][A-Z0-9_-]*$/,
    "Use letters, numbers, hyphens or underscores for the category code.",
  );
const fields = {
  name: z.string().trim().min(1, "Category name is required.").max(120),
  defaultUnit: z.enum(UNITS),
  description: z.string().trim().max(500).default(""),
};
const versionSchema = z.number().int().min(1).max(4294967294);
const createSchema = z.object({ code: codeSchema, ...fields }).strict();
const updateSchema = z.object({ ...fields, version: versionSchema }).strict();
const deleteSchema = z.object({ version: versionSchema }).strict();
const columns = "code, name, default_unit, description, version";

function publicCategory(row) {
  return {
    code: row.code,
    name: row.name,
    defaultUnit: row.default_unit,
    description: row.description ?? "",
    version: Number(row.version),
  };
}

async function readCategory(connection, code, lock = false) {
  const [rows] = await connection.execute(
    `SELECT ${columns} FROM categories WHERE code = ?${lock ? " FOR UPDATE" : ""}`,
    [code],
  );
  if (!rows[0]) throw new ApiError(404, "NOT_FOUND", "Category not found.");
  return rows[0];
}

function checkVersion(row, expected) {
  if (Number(row.version) !== expected)
    throw new ApiError(
      409,
      "CATEGORY_CHANGED",
      "This category changed. Refresh the list, reopen the form and try again.",
    );
}

async function checkName(connection, name, code) {
  const [rows] = await connection.execute(
    "SELECT code FROM categories WHERE name = ? AND code <> ? LIMIT 1",
    [name, code],
  );
  if (rows.length)
    throw new ApiError(
      409,
      "DUPLICATE_CATEGORY",
      "This category name already exists.",
      { name: "This category name already exists." },
    );
}

async function writeCategory(db, operation) {
  try {
    return await inTransaction(db, operation);
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY")
      throw new ApiError(
        409,
        "DUPLICATE_CATEGORY",
        "This category code or name already exists.",
      );
    if (error.code === "ER_ROW_IS_REFERENCED_2")
      throw new ApiError(
        409,
        "CATEGORY_IN_USE",
        "Materials are using this category. It cannot be deleted.",
      );
    throw error;
  }
}

export function categoryRoutes(
  db,
  security,
  { verifyCategoryCanDelete = null } = {},
) {
  const router = Router();
  router.use(security.requireAuth);

  // Categories are shared catalog metadata, not location-specific stock data.
  router.get("/", async (req, res) => {
    const [rows] = await db.execute(
      `SELECT ${columns} FROM categories ORDER BY code`,
    );
    res.json({
      success: true,
      categories: rows.map(publicCategory),
      units: UNITS,
      deletionAvailable:
        WRITERS.includes(req.user.role) &&
        typeof verifyCategoryCanDelete === "function",
    });
  });

  router.post(
    "/",
    security.requireRole(...WRITERS),
    security.requireCsrf,
    async (req, res) => {
      const form = parse(createSchema, req.body);
      const category = await writeCategory(db, async (connection) => {
        await lockWriter(connection, req.user.id);
        const [existing] = await connection.execute(
          "SELECT code FROM categories WHERE code = ?",
          [form.code],
        );
        if (existing.length)
          throw new ApiError(
            409,
            "DUPLICATE_CATEGORY",
            "This category code already exists.",
            { code: "This category code already exists." },
          );
        await checkName(connection, form.name, form.code);
        await connection.execute(
          "INSERT INTO categories (code, name, default_unit, description, version) VALUES (?, ?, ?, ?, 1)",
          [form.code, form.name, form.defaultUnit, form.description],
        );
        return publicCategory(await readCategory(connection, form.code));
      });
      res.status(201).json({ success: true, category });
    },
  );

  router.put(
    "/:code",
    security.requireRole(...WRITERS),
    security.requireCsrf,
    async (req, res) => {
      const code = parse(codeSchema, req.params.code);
      const form = parse(updateSchema, req.body);
      const category = await writeCategory(db, async (connection) => {
        await lockWriter(connection, req.user.id);
        const old = await readCategory(connection, code, true);
        checkVersion(old, form.version);
        await checkName(connection, form.name, code);
        // This is a default for new materials, not a conversion of existing stock.
        await connection.execute(
          "UPDATE categories SET name = ?, default_unit = ?, description = ?, version = version + 1 WHERE code = ? AND version = ?",
          [form.name, form.defaultUnit, form.description, code, form.version],
        );
        return publicCategory(await readCategory(connection, code));
      });
      res.json({ success: true, category });
    },
  );

  router.delete(
    "/:code",
    security.requireRole(...WRITERS),
    security.requireCsrf,
    async (req, res) => {
      const code = parse(codeSchema, req.params.code);
      const form = parse(deleteSchema, req.body);
      await writeCategory(db, async (connection) => {
        await lockWriter(connection, req.user.id);
        const old = await readCategory(connection, code, true);
        checkVersion(old, form.version);
        // The materials catalog is still frontend data. Never assume that an empty
        // or missing backend materials table proves that a category is unused.
        if (
          typeof verifyCategoryCanDelete !== "function" ||
          (await verifyCategoryCanDelete(connection, code)) !== true
        ) {
          throw new ApiError(
            409,
            "CATEGORY_USAGE_UNAVAILABLE",
            "Material usage cannot be verified. This category cannot be deleted right now.",
          );
        }
        await connection.execute(
          "DELETE FROM categories WHERE code = ? AND version = ?",
          [code, form.version],
        );
      });
      res.json({ success: true });
    },
  );
  return router;
}
