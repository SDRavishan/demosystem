import { pool } from "../src/db.js";
try {
  const [result] = await pool.execute(
    "DELETE FROM stock_assistant_usage WHERE expires_at <= UTC_TIMESTAMP(3) LIMIT 1000",
  );
  console.log(
    `Removed ${result.affectedRows} expired assistant quota counters. Run again if 1000 were removed.`,
  );
} catch {
  console.error(
    "Assistant quota cleanup failed. Check the database configuration and migration 014.",
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}