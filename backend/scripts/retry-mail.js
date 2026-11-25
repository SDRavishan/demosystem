import { pool } from "../src/db.js";
import { retryFailedEmailEvent } from "../src/mail-repository.js";
import { safeMailError } from "../src/mailer.js";
try {
  const value = process.argv[2];
  if (process.argv.length !== 3 || !/^\d+$/.test(value ?? ""))
    throw new Error("Usage: node scripts/retry-mail.js OUTBOX_ID");
  const [mapped] = await pool.execute(
    `SELECT i.digest_id FROM stock_alert_email_digest_items i
    JOIN stock_alert_email_deliveries d ON d.id = i.delivery_id WHERE d.outbox_id = ? LIMIT 1`,
    [Number(value)],
  );
  if (mapped.length) {
    console.error(
      "This event belongs to a digest. Inspect the digest table and use: node scripts/retry-digest.js DIGEST_ID",
    );
    process.exitCode = 1;
  } else await retryFailedEmailEvent(pool, Number(value));
  if (!mapped.length)
    console.log(
      "Failed recipients were requeued. Previously SENT/SKIPPED recipients were preserved. The enabled worker will recheck current stock and permissions before sending.",
    );
} catch (error) {
  console.error(
    `Retry not completed: ${safeMailError(error)}. Pass one FAILED numeric outbox ID; check DB connectivity and migrations 011/012.`,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}