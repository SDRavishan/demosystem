import { pool } from "../src/db.js";
try {
  const [result] = await pool.execute(`DELETE FROM auth_sessions
    WHERE expires_at <= UTC_TIMESTAMP(3) OR idle_expires_at <= UTC_TIMESTAMP(3)`);
  console.log(`Expired sessions removed: ${result.affectedRows}`);
} catch (error) {
  console.error(`Cleanup failed: ${error.code || "DATABASE_ERROR"}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
