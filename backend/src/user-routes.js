import { Router } from "express";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { ApiError, parse } from "./errors.js";
import { inTransaction } from "./db.js";
import {
  emailSchema,
  passwordSchema,
  publicUser,
  ROLES,
  usernameSchema,
} from "./security.js";

const details = {
  email: emailSchema,
  fullName: z.string().trim().min(1).max(120),
  contactNumber: z
    .string()
    .transform((value) => value.replace(/\s/g, ""))
    .pipe(
      z.string().regex(/^0\d{9}$/, "Enter a valid 10-digit contact number."),
    ),
  username: usernameSchema,
  role: z.enum(ROLES),
  assignedLocation: z
    .string()
    .trim()
    .min(1, "Assign a storage location.")
    .max(20),
};
const createSchema = z
  .object({ ...details, password: passwordSchema, confirmPassword: z.string() })
  .strict()
  .refine((form) => form.password === form.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });
const updateSchema = z
  .object({
    ...details,
    // Omission preserves the email for older clients; new forms require it.
    email: emailSchema.optional(),
    isActive: z.boolean(),
    password: z.union([z.literal(""), passwordSchema]).optional(),
    confirmPassword: z.string().optional(),
  })
  .strict()
  .refine((form) => (form.password || "") === (form.confirmPassword || ""), {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });
const publicColumns =
  "id, full_name, contact_number, username, role, assigned_location, is_active, user_number, email";

async function readPublicUser(connection, id) {
  const [rows] = await connection.execute(
    `SELECT ${publicColumns} FROM users WHERE id = ?`,
    [id],
  );
  if (!rows[0]) throw new ApiError(404, "NOT_FOUND", "User not found.");
  return publicUser(rows[0]);
}

async function lockAdmin(connection, userId) {
  // Serialize administrative account changes and re-check the actor inside the transaction.
  const [admins] = await connection.execute(`
    SELECT id FROM users WHERE role = 'ADMIN' AND is_active = 1 ORDER BY id FOR UPDATE`);
  if (!admins.some((admin) => admin.id === userId)) {
    throw new ApiError(403, "FORBIDDEN", "Administrator access is required.");
  }
}

async function checkLocation(connection, code) {
  const [rows] = await connection.execute(
    "SELECT code FROM locations WHERE code = ? AND is_active = 1 FOR SHARE",
    [code],
  );
  if (!rows.length)
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Select an active storage location.",
      { assignedLocation: "Select an active storage location." },
    );
}

export function userRoutes(db, security) {
  const router = Router();
  router.use(security.requireAuth, security.requireRole("ADMIN"));

  router.get("/locations", async (req, res) => {
    const [locations] = await db.execute(
      "SELECT code, name FROM locations WHERE is_active = 1 ORDER BY code",
    );
    res.json({ success: true, locations });
  });

  router.get("/", async (req, res) => {
    const [rows] = await db.execute(
      `SELECT ${publicColumns} FROM users ORDER BY created_at DESC, id`,
    );
    res.json({ success: true, users: rows.map(publicUser) });
  });

  router.post("/", security.requireCsrf, async (req, res) => {
    const form = parse(createSchema, req.body);
    const id = randomUUID();
    const passwordHash = await bcrypt.hash(form.password, 12);
    const user = await inTransaction(db, async (connection) => {
      await lockAdmin(connection, req.user.id);
      await checkLocation(connection, form.assignedLocation);
      // MySQL assigns user_number. Keep the UUID for relationships and API paths.
      await connection.execute(
        `INSERT INTO users
        (id, full_name, contact_number, username, password_hash, role, assigned_location, email, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          id,
          form.fullName,
          form.contactNumber,
          form.username,
          passwordHash,
          form.role,
          form.assignedLocation,
          form.email,
        ],
      );
      return readPublicUser(connection, id);
    });
    res.status(201).json({
      success: true,
      user,
    });
  });

  router.put("/:id", security.requireCsrf, async (req, res) => {
    const form = parse(updateSchema, req.body);
    const id = req.params.id;
    if (id.length > 36)
      throw new ApiError(400, "INVALID_ID", "Invalid user ID.");
    const newHash = form.password ? await bcrypt.hash(form.password, 12) : null;
    let revoked = false;
    const user = await inTransaction(db, async (connection) => {
      await lockAdmin(connection, req.user.id);
      const [rows] = await connection.execute(
        "SELECT * FROM users WHERE id = ? FOR UPDATE",
        [id],
      );
      const old = rows[0];
      if (!old) throw new ApiError(404, "NOT_FOUND", "User not found.");
      if (
        id === req.user.id &&
        (!form.isActive ||
          form.role !== "ADMIN" ||
          form.assignedLocation !== old.assigned_location)
      ) {
        throw new ApiError(
          409,
          "SELF_CHANGE_REJECTED",
          "You cannot deactivate, demote or reassign your own account.",
        );
      }
      await checkLocation(connection, form.assignedLocation);
      await connection.execute(
        `UPDATE users SET full_name = ?, contact_number = ?, username = ?,
        role = ?, assigned_location = ?, is_active = ?, password_hash = ?, email = ? WHERE id = ?`,
        [
          form.fullName,
          form.contactNumber,
          form.username,
          form.role,
          form.assignedLocation,
          form.isActive,
          newHash || old.password_hash,
          form.email === undefined ? (old.email ?? null) : form.email,
          id,
        ],
      );
      revoked =
        Boolean(newHash) ||
        old.role !== form.role ||
        old.assigned_location !== form.assignedLocation ||
        !form.isActive ||
        old.username !== form.username;
      if (revoked)
        await connection.execute(
          "DELETE FROM auth_sessions WHERE user_id = ?",
          [id],
        );
      return readPublicUser(connection, id);
    });
    res.json({
      success: true,
      reauthenticate: revoked && id === req.user.id,
      user,
    });
  });

  // Preserve user IDs for future stock/audit records: DELETE means deactivate.
  router.delete("/:id", security.requireCsrf, async (req, res) => {
    if (req.params.id === req.user.id)
      throw new ApiError(
        409,
        "SELF_DELETE_REJECTED",
        "You cannot deactivate your own account.",
      );
    await inTransaction(db, async (connection) => {
      await lockAdmin(connection, req.user.id);
      const [result] = await connection.execute(
        "UPDATE users SET is_active = 0 WHERE id = ?",
        [req.params.id],
      );
      if (!result.affectedRows)
        throw new ApiError(404, "NOT_FOUND", "User not found.");
      await connection.execute("DELETE FROM auth_sessions WHERE user_id = ?", [
        req.params.id,
      ]);
    });
    res.json({ success: true });
  });
  return router;
}
