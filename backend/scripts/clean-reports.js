import { pool } from "../src/db.js";
try {
  const [result] = await pool.execute(
    "DELETE FROM report_snapshots WHERE expires_at <= UTC_TIMESTAMP(3) LIMIT 1000",
  );
  console.log(
    `Removed ${result.affectedRows} expired report snapshots. Run again if 1000 were removed.`,
  );
} catch (error) {
  console.error(
    `Report cleanup failed: ${["ER_NO_SUCH_TABLE", "ECONNREFUSED", "ER_ACCESS_DENIED_ERROR"].includes(error.code) ? error.code : "DATABASE_ERROR"}. Check DB settings and migration 013.`,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}