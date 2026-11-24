import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { ApiError } from "./errors.js";

export const ROLES = ["ADMIN", "STORE_MANAGER", "PRODUCTION_MANAGER"];
export const hashToken = (token) =>
  createHash("sha256").update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("hex");
export const tokenPattern = /^[a-f0-9]{64}$/;
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .email("Enter a valid email address.");
export const passwordSchema = z
  .string()
  .min(15, "Use at least 15 characters.")
  .refine(
    (value) => Buffer.byteLength(value, "utf8") <= 72,
    "Password must be at most 72 UTF-8 bytes.",
  );
export const usernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(50)
  .regex(
    /^[A-Za-z0-9._-]+$/,
    "Use letters, numbers, dots, underscores or hyphens.",
  )
  .transform((value) => value.toLowerCase());

// A fixed valid hash prevents the non-existent-user branch skipping bcrypt entirely.
export const dummyPasswordHash = bcrypt.hashSync(
  randomBytes(32).toString("hex"),
  12,
);

export function cookieOptions(config) {
  return {
    httpOnly: true,
    secure: config.production,
    sameSite: "lax",
    path: "/",
  };
}

export function requireTrustedOrigin(config) {
  return (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    if (req.get("origin") !== config.origin) {
      throw new ApiError(
        403,
        "ORIGIN_REJECTED",
        "Request origin is not allowed.",
      );
    }
    next();
  };
}

export function createAuthentication(db, config) {
  const clear = (res) =>
    res.clearCookie(config.cookieName, cookieOptions(config));
  const denied = (res) => {
    clear(res);
    throw new ApiError(401, "UNAUTHENTICATED", "Please sign in again.");
  };

  async function requireAuth(req, res, next) {
    const token = req.cookies[config.cookieName];
    if (typeof token !== "string" || !tokenPattern.test(token))
      return denied(res);
    const [rows] = await db.execute(
      `
      SELECT s.token_hash, s.csrf_token, s.remember_me,
        u.id, u.user_number, u.full_name, u.contact_number, u.username, u.email, u.role, u.assigned_location,
        l.name AS location_name
      FROM auth_sessions s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN locations l ON l.code = u.assigned_location
      WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP(3)
        AND s.idle_expires_at > UTC_TIMESTAMP(3) AND u.is_active = 1
        AND (u.role = 'ADMIN' OR l.is_active = 1)
      LIMIT 1`,
      [hashToken(token)],
    );
    const session = rows[0];
    if (!session) return denied(res);

    const idleSeconds = session.remember_me ? 7 * 24 * 3600 : 30 * 60;
    const [updated] = await db.execute(
      `
      UPDATE auth_sessions
      SET last_seen_at = UTC_TIMESTAMP(3),
        idle_expires_at = LEAST(expires_at, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? SECOND))
      WHERE token_hash = ? AND expires_at > UTC_TIMESTAMP(3)
        AND idle_expires_at > UTC_TIMESTAMP(3)`,
      [idleSeconds, session.token_hash],
    );
    if (!updated.affectedRows) return denied(res);

    req.user = publicUser(session);
    req.session = session;
    next();
  }

  function requireCsrf(req, res, next) {
    const supplied = req.get("x-csrf-token");
    const expected = req.session.csrf_token;
    if (
      typeof supplied !== "string" ||
      !tokenPattern.test(supplied) ||
      !timingSafeEqual(
        Buffer.from(supplied, "hex"),
        Buffer.from(expected, "hex"),
      )
    ) {
      throw new ApiError(
        403,
        "CSRF_REJECTED",
        "Please refresh the page and try again.",
      );
    }
    next();
  }

  const requireRole =
    (...roles) =>
    (req, res, next) => {
      if (!roles.includes(req.user.role))
        throw new ApiError(
          403,
          "FORBIDDEN",
          "You do not have permission to access this resource.",
        );
      next();
    };
  return { requireAuth, requireCsrf, requireRole, clear };
}

export function publicUser(row) {
  const number = Number(row.user_number);
  const userCode =
    Number.isInteger(number) && number > 0 && number <= 4294967295
      ? `U${String(number).padStart(3, "0")}`
      : null;
  return {
    id: row.id,
    userCode,
    fullName: row.full_name,
    contactNumber: row.contact_number,
    username: row.username,
    email: row.email ?? null,
    role: row.role,
    assignedLocation: row.assigned_location,
    locationName: row.location_name ?? null,
    ...(row.is_active === undefined
      ? {}
      : { isActive: Boolean(row.is_active) }),
  };
}
