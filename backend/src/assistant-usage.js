import { createHash } from "node:crypto";
import { ApiError } from "./errors.js";
import { inTransaction } from "./db.js";
export async function reserveAssistantUsage(
  db,
  userId,
  settings,
  at = new Date(),
) {
  const day = at.toISOString().slice(0, 10),
    minute = at.toISOString().slice(0, 16);
  const user = createHash("sha256").update(userId).digest("hex").slice(0, 32);
  const expiry = new Date(at.getTime() + 8 * 86400000);
  // Same lock order on every instance. Reserve before Google; uncertain/failed
  // network attempts remain counted and are never automatically replayed.
  const buckets = [
    [`project:day:${day}`, settings.projectPerDay],
    [`project:minute:${minute}`, settings.projectPerMinute],
    [`user:day:${day}:${user}`, settings.userPerDay],
  ];
  await inTransaction(db, async (connection) => {
    for (const [key, limit] of buckets) {
      await connection.execute(
        "INSERT INTO stock_assistant_usage (bucket_key, used_count, expires_at) VALUES (?, 0, ?) ON DUPLICATE KEY UPDATE bucket_key = stock_assistant_usage.bucket_key",
        [key, expiry],
      );
      const [rows] = await connection.execute(
        "SELECT used_count FROM stock_assistant_usage WHERE bucket_key = ? FOR UPDATE",
        [key],
      );
      if (Number(rows[0].used_count) >= limit)
        throw new ApiError(
          429,
          "ASSISTANT_APP_LIMIT",
          "The assistant usage limit has been reached. Please try again later.",
        );
      await connection.execute(
        "UPDATE stock_assistant_usage SET used_count = used_count + 1 WHERE bucket_key = ?",
        [key],
      );
    }
  });
}