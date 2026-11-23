import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { ApiError, parse } from "./errors.js";
import { inTransaction } from "./db.js";
import {
  cookieOptions,
  dummyPasswordHash,
  hashToken,
  newToken,
  publicUser,
  tokenPattern,
  usernameSchema,
} from "./security.js";

const loginSchema = z
  .object({
    username: usernameSchema,
    password: z
      .string()
      .min(1)
      .refine((value) => Buffer.byteLength(value, "utf8") <= 72),
    rememberMe: z.boolean().default(false),
  })
  .strict();

const limitResponse = {
  success: false,
  code: "RATE_LIMITED",
  message: "Too many sign-in attempts. Please try again later.",
};

export function authRoutes(db, config, security) {
  const router = Router();
  const ipLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: limitResponse,
  });
  const accountLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    keyGenerator: (req) =>
      hashToken(
        String(req.body?.username ?? "")
          .trim()
          .toLowerCase(),
      ),
    message: limitResponse,
  });

  router.post("/login", ipLimiter, accountLimiter, async (req, res) => {
    const form = parse(loginSchema, req.body);
    const [rows] = await db.execute(
      `
      SELECT u.*, l.name AS location_name, l.is_active AS location_active
      FROM users u LEFT JOIN locations l ON l.code = u.assigned_location
      WHERE u.username = ? LIMIT 1`,
      [form.username],
    );
    const user = rows[0];
    const matches = await bcrypt.compare(
      form.password,
      user?.password_hash || dummyPasswordHash,
    );
    if (
      !matches ||
      !user ||
      !user.is_active ||
      (user.role !== "ADMIN" && !user.location_active)
    ) {
      throw new ApiError(
        401,
        "INVALID_CREDENTIALS",
        "Invalid username or password.",
      );
    }

    const token = newToken();
    const csrf = newToken();
    const absoluteSeconds = form.rememberMe ? 30 * 24 * 3600 : 8 * 3600;
    const idleSeconds = form.rememberMe ? 7 * 24 * 3600 : 30 * 60;
    const previous = req.cookies[config.cookieName];

    await inTransaction(db, async (connection) => {
      // Prevent issuing a session from a password/account state changed during bcrypt.
      const [current] = await connection.execute(
        `
        SELECT id, password_hash, is_active, role, assigned_location
        FROM users WHERE id = ? FOR SHARE`,
        [user.id],
      );
      const fresh = current[0];
      if (
        !fresh ||
        !fresh.is_active ||
        fresh.password_hash !== user.password_hash ||
        fresh.role !== user.role ||
        fresh.assigned_location !== user.assigned_location
      ) {
        throw new ApiError(
          401,
          "INVALID_CREDENTIALS",
          "Invalid username or password.",
        );
      }
      if (fresh.role !== "ADMIN") {
        const [location] = await connection.execute(
          "SELECT is_active FROM locations WHERE code = ? FOR SHARE",
          [fresh.assigned_location],
        );
        if (!location[0]?.is_active)
          throw new ApiError(
            401,
            "INVALID_CREDENTIALS",
            "Invalid username or password.",
          );
      }
      if (typeof previous === "string" && tokenPattern.test(previous)) {
        await connection.execute(
          "DELETE FROM auth_sessions WHERE token_hash = ?",
          [hashToken(previous)],
        );
      }
      await connection.execute(
        `
        INSERT INTO auth_sessions
          (token_hash, user_id, csrf_token, remember_me, created_at, last_seen_at, expires_at, idle_expires_at)
        VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3),
          DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? SECOND),
          DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? SECOND))`,
        [
          hashToken(token),
          user.id,
          csrf,
          form.rememberMe,
          absoluteSeconds,
          idleSeconds,
        ],
      );
    });

    res.cookie(config.cookieName, token, {
      ...cookieOptions(config),
      ...(form.rememberMe ? { maxAge: absoluteSeconds * 1000 } : {}),
    });
    res.json({ success: true, user: publicUser(user), csrfToken: csrf });
  });

  router.get("/me", security.requireAuth, (req, res) => {
    res.json({
      success: true,
      user: req.user,
      csrfToken: req.session.csrf_token,
    });
  });

  router.post(
    "/logout",
    security.requireAuth,
    security.requireCsrf,
    async (req, res) => {
      await db.execute("DELETE FROM auth_sessions WHERE token_hash = ?", [
        req.session.token_hash,
      ]);
      security.clear(res);
      res.json({ success: true });
    },
  );

  router.post(
    "/logout-all",
    security.requireAuth,
    security.requireCsrf,
    async (req, res) => {
      await db.execute("DELETE FROM auth_sessions WHERE user_id = ?", [
        req.user.id,
      ]);
      security.clear(res);
      res.json({ success: true });
    },
  );

  return router;
}
