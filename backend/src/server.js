import { config } from "./config.js";
import { pool } from "./db.js";
import { createApp } from "./app.js";
import { readMailConfig } from "./mail-config.js";
import { createMailer, safeMailError } from "./mailer.js";
import { createDigestWorker } from "./mail-digest-worker.js";
let mailer, worker;
try {
  const mailSettings = readMailConfig();
  await pool.execute("SELECT 1");
  console.log("MySQL connected successfully.");
  if (mailSettings.enabled) {
    // Check migrations 011 and 012 before enabling digest delivery.
    await pool.execute("SELECT outbox_id FROM stock_alert_email_jobs LIMIT 0");
    await pool.execute("SELECT id FROM stock_alert_email_deliveries LIMIT 0");
    await pool.execute("SELECT id FROM stock_alert_email_digests LIMIT 0");
    await pool.execute(
      "SELECT digest_id FROM stock_alert_email_digest_items LIMIT 0",
    );
    const [digestControl] = await pool.execute(
      "SELECT id FROM stock_alert_digest_control WHERE id = 1",
    );
    if (!digestControl.length) throw new Error("Run SQL migration 012.");
    mailer = createMailer(mailSettings);
    worker = createDigestWorker({ db: pool, settings: mailSettings, mailer });
  }
  const server = createApp(pool, config).listen(config.port, () => {
    console.log(`Backend listening on port ${config.port}`);
    if (worker) {
      worker.start();
      console.log("Low-stock email digest worker enabled.");
    } else console.log("Email delivery disabled (MAIL_ENABLED=false).");
  });
  server.on("error", (error) => {
    console.error(`Server error: ${error.code || "STARTUP_FAILED"}`);
    process.exit(1);
  });
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    const timeout = setTimeout(() => {
      mailer?.close();
      process.exit(1);
    }, 45000);
    timeout.unref();
    const httpClosed = new Promise((resolve) => server.close(resolve));
    await worker?.stop();
    mailer?.close();
    await httpClosed;
    await pool.end();
    clearTimeout(timeout);
    process.exit(0);
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
} catch (error) {
  // Configuration messages contain field names only. Never print SMTP credentials.
  const code = safeMailError(error);
  if (error.code === "MAIL_CONFIGURATION_ERROR") console.error(error.message);
  console.error(
    `Startup failed: ${code}. Check backend .env and SQL migrations.`,
  );
  mailer?.close();
  await pool.end();
  process.exit(1);
}