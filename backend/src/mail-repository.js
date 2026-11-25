import { randomUUID } from "node:crypto";
import { inTransaction } from "./db.js";
import { retrySeconds } from "./mailer.js";
const lost = () =>
  Object.assign(new Error("Email job lease is no longer owned."), {
    code: "LEASE_LOST",
  });
// SMTP is never called inside these database transactions.
export function createMailRepository(db, settings) {
  async function owned(connection, job) {
    const [rows] = await connection.execute(
      `SELECT o.id FROM stock_alert_outbox o JOIN stock_alert_email_jobs j ON j.outbox_id = o.id
      WHERE o.id = ? AND o.status = 'PROCESSING' AND j.lease_token = ? AND j.lease_expires_at > UTC_TIMESTAMP(3) FOR UPDATE`,
      [job.id, job.token],
    );
    if (!rows.length) throw lost();
    await connection.execute(
      "UPDATE stock_alert_email_jobs SET lease_expires_at = TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)), updated_at = UTC_TIMESTAMP(3) WHERE outbox_id = ? AND lease_token = ?",
      [settings.leaseSeconds, job.id, job.token],
    );
  }
  const withLease = (job, callback) =>
    inTransaction(db, async (connection) => {
      await owned(connection, job);
      return callback(connection);
    });
  async function release(
    connection,
    job,
    status,
    errorCode = null,
    nextSeconds = null,
  ) {
    if (nextSeconds !== null)
      await connection.execute(
        "UPDATE stock_alert_outbox SET status = ?, available_at = TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)) WHERE id = ?",
        [status, nextSeconds, job.id],
      );
    else if (status === "PENDING")
      await connection.execute(
        `UPDATE stock_alert_outbox SET status = 'PENDING', available_at =
      (SELECT MIN(available_at) FROM stock_alert_email_deliveries WHERE outbox_id = ? AND status = 'PENDING') WHERE id = ?`,
        [job.id, job.id],
      );
    else
      await connection.execute(
        "UPDATE stock_alert_outbox SET status = ? WHERE id = ?",
        [status, job.id],
      );
    await connection.execute(
      `UPDATE stock_alert_email_jobs SET lease_token = NULL, lease_expires_at = NULL, last_error_code = ?,
      finished_at = CASE WHEN ? = 'PENDING' THEN NULL ELSE UTC_TIMESTAMP(3) END, updated_at = UTC_TIMESTAMP(3) WHERE outbox_id = ? AND lease_token = ?`,
      [errorCode, status, job.id, job.token],
    );
    return status;
  }
  return {
    async claim() {
      return inTransaction(db, async (connection) => {
        const [rows] =
          await connection.execute(`SELECT o.id, o.payload_json, o.attempts, j.initialized FROM stock_alert_outbox o
          LEFT JOIN stock_alert_email_jobs j ON j.outbox_id = o.id
          WHERE (o.status = 'PENDING' AND o.available_at <= UTC_TIMESTAMP(3))
          OR (o.status = 'PROCESSING' AND (j.lease_expires_at <= UTC_TIMESTAMP(3) OR j.outbox_id IS NULL))
          ORDER BY o.id LIMIT 1 FOR UPDATE SKIP LOCKED`);
        if (!rows[0]) return null;
        const job = {
          ...rows[0],
          id: Number(rows[0].id),
          attempts: Number(rows[0].attempts) + 1,
          initialized: Boolean(rows[0].initialized),
          token: randomUUID(),
        };
        await connection.execute(
          `INSERT INTO stock_alert_email_jobs (outbox_id, initialized, lease_token, lease_expires_at, updated_at)
          VALUES (?, 0, ?, TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)), UTC_TIMESTAMP(3))
          ON DUPLICATE KEY UPDATE lease_token = ?, lease_expires_at = TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)), updated_at = UTC_TIMESTAMP(3)`,
          [
            job.id,
            job.token,
            settings.leaseSeconds,
            job.token,
            settings.leaseSeconds,
          ],
        );
        await connection.execute(
          "UPDATE stock_alert_outbox SET status = 'PROCESSING', attempts = attempts + 1 WHERE id = ?",
          [job.id],
        );
        return job;
      });
    },
    async context(job) {
      const [rows] = await db.execute(
        `SELECT o.transaction_id, t.location_code, l.name AS location_name, l.is_active AS location_active,
        t.material_code, m.name AS material_name, t.unit AS transaction_unit, t.new_quantity AS event_quantity, t.created_at AS event_at,
        s.quantity AS current_quantity, m.unit AS current_unit, m.minimum_stock,
        EXISTS(SELECT 1 FROM stock_alert_outbox newer JOIN stock_transactions nt ON nt.id = newer.transaction_id
          WHERE newer.id > o.id AND nt.location_code = t.location_code AND nt.material_code = t.material_code) AS superseded
        FROM stock_alert_outbox o JOIN stock_transactions t ON t.id = o.transaction_id
        LEFT JOIN locations l ON l.code = t.location_code LEFT JOIN materials m ON m.code = t.material_code
        LEFT JOIN warehouse_stock s ON s.location_code = t.location_code AND s.material_code = t.material_code
        WHERE o.id = ?`,
        [job.id],
      );
      return rows[0] ?? null;
    },
    initialize(job, recipients) {
      return withLease(job, async (connection) => {
        for (const email of recipients)
          await connection.execute(
            `INSERT IGNORE INTO stock_alert_email_deliveries
          (outbox_id, recipient_email, available_at, created_at, updated_at) VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
            [job.id, email],
          );
        await connection.execute(
          "UPDATE stock_alert_email_jobs SET initialized = 1, updated_at = UTC_TIMESTAMP(3) WHERE outbox_id = ? AND lease_token = ?",
          [job.id, job.token],
        );
      });
    },
    async deliveries(job) {
      const [rows] = await db.execute(
        "SELECT id, recipient_email, status, attempts, available_at FROM stock_alert_email_deliveries WHERE outbox_id = ? ORDER BY id",
        [job.id],
      );
      return rows;
    },
    beginDelivery(job, delivery) {
      return withLease(job, async (connection) => {
        const [rows] = await connection.execute(
          `SELECT id, recipient_email, status, attempts, (available_at <= UTC_TIMESTAMP(3)) AS ready
          FROM stock_alert_email_deliveries WHERE id = ? AND outbox_id = ? FOR UPDATE`,
          [delivery.id, job.id],
        );
        const row = rows[0];
        if (!row || row.status !== "PENDING" || !row.ready) return null;
        if (Number(row.attempts) >= settings.maxAttempts) {
          await connection.execute(
            "UPDATE stock_alert_email_deliveries SET status = 'FAILED', last_error_code = 'ATTEMPTS_EXHAUSTED', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND outbox_id = ?",
            [row.id, job.id],
          );
          return null;
        }
        await connection.execute(
          "UPDATE stock_alert_email_deliveries SET attempts = attempts + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND outbox_id = ?",
          [row.id, job.id],
        );
        return { ...row, attempts: Number(row.attempts) + 1 };
      });
    },
    sent(job, delivery, messageId) {
      return withLease(job, (connection) =>
        connection.execute(
          `UPDATE stock_alert_email_deliveries SET status = 'SENT', sent_at = UTC_TIMESTAMP(3), last_error_code = NULL,
        smtp_message_id = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND outbox_id = ? AND status = 'PENDING'`,
          [String(messageId ?? "").slice(0, 255), delivery.id, job.id],
        ),
      );
    },
    failed(job, delivery, errorCode, permanent = false) {
      const status =
        permanent || delivery.attempts >= settings.maxAttempts
          ? "FAILED"
          : "PENDING";
      return withLease(job, (connection) =>
        connection.execute(
          `UPDATE stock_alert_email_deliveries SET status = ?, last_error_code = ?,
        available_at = TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND outbox_id = ? AND status = 'PENDING'`,
          [
            status,
            errorCode,
            retrySeconds(delivery.attempts),
            delivery.id,
            job.id,
          ],
        ),
      );
    },
    skipDelivery(job, delivery) {
      return withLease(job, (connection) =>
        connection.execute(
          "UPDATE stock_alert_email_deliveries SET status = 'SKIPPED', last_error_code = 'RECIPIENT_NO_LONGER_ELIGIBLE', updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND outbox_id = ? AND status = 'PENDING'",
          [delivery.id, job.id],
        ),
      );
    },
    stopEvent(job, status, errorCode) {
      return withLease(job, async (connection) => {
        await connection.execute(
          "UPDATE stock_alert_email_deliveries SET status = 'SKIPPED', last_error_code = ?, updated_at = UTC_TIMESTAMP(3) WHERE outbox_id = ? AND status = 'PENDING'",
          [errorCode, job.id],
        );
        return release(connection, job, status, errorCode);
      });
    },
    noRecipients(job) {
      return withLease(job, (connection) =>
        release(
          connection,
          job,
          job.attempts >= settings.maxAttempts ? "FAILED" : "PENDING",
          "NO_RECIPIENTS",
          retrySeconds(job.attempts),
        ),
      );
    },
    finish(job) {
      return withLease(job, async (connection) => {
        const [rows] = await connection.execute(
          "SELECT status FROM stock_alert_email_deliveries WHERE outbox_id = ?",
          [job.id],
        );
        if (rows.some((row) => row.status === "PENDING"))
          return release(connection, job, "PENDING");
        if (rows.some((row) => row.status === "FAILED"))
          return release(connection, job, "FAILED", "DELIVERY_FAILED");
        return release(
          connection,
          job,
          rows.some((row) => row.status === "SENT") ? "SENT" : "SKIPPED",
          rows.some((row) => row.status === "SENT")
            ? null
            : "NO_ELIGIBLE_RECIPIENTS",
        );
      });
    },
  };
}
export async function retryFailedEmailEvent(db, id) {
  if (!Number.isInteger(id) || id < 1 || id > 4294967295)
    throw new Error("Enter one numeric outbox ID.");
  return inTransaction(db, async (connection) => {
    const [rows] = await connection.execute(
      "SELECT status FROM stock_alert_outbox WHERE id = ? FOR UPDATE",
      [id],
    );
    if (rows[0]?.status !== "FAILED")
      throw new Error("Only a FAILED outbox event can be retried.");
    // Recheck mapping after locking the event, so the legacy retry path cannot
    // reset material rows whose retry is now owned by a digest.
    const [mapped] = await connection.execute(
      `SELECT i.digest_id FROM stock_alert_email_digest_items i
      JOIN stock_alert_email_deliveries d ON d.id = i.delivery_id WHERE d.outbox_id = ? LIMIT 1`,
      [id],
    );
    if (mapped.length)
      throw Object.assign(
        new Error("Retry the failed digest instead of its material event."),
        { code: "DIGEST_RETRY_REQUIRED" },
      );
    await connection.execute(
      "UPDATE stock_alert_email_deliveries SET status = 'PENDING', attempts = 0, last_error_code = NULL, available_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE outbox_id = ? AND status = 'FAILED'",
      [id],
    );
    await connection.execute(
      "UPDATE stock_alert_outbox SET status = 'PENDING', attempts = 0, available_at = UTC_TIMESTAMP(3) WHERE id = ?",
      [id],
    );
    await connection.execute(
      "UPDATE stock_alert_email_jobs SET lease_token = NULL, lease_expires_at = NULL, last_error_code = NULL, finished_at = NULL, updated_at = UTC_TIMESTAMP(3) WHERE outbox_id = ?",
      [id],
    );
  });
}