import { config } from "./config.js";
import { pool } from "./db.js";
import { createApp } from "./app.js";

try {
  await pool.execute("SELECT 1");
  console.log("MySQL connected successfully.");
  const server = createApp(pool, config).listen(config.port, () => {
    console.log(`Backend listening on port ${config.port}`);
  });
  server.on("error", (error) => {
    console.error(`Server error: ${error.code || "STARTUP_FAILED"}`);
    process.exit(1);
  });
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    const timeout = setTimeout(() => process.exit(1), 10000);
    timeout.unref();
    server.close(async () => {
      await pool.end();
      clearTimeout(timeout);
      process.exit(0);
    });
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
} catch (error) {
  console.error(`Startup failed: ${error.code || "CONFIGURATION_ERROR"}`);
  await pool.end();
  process.exit(1);
}
