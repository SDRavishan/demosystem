import { randomUUID } from "node:crypto";
import { inTransaction } from "./db.js";
import { createMailRepository } from "./mail-repository.js";
import { digestWindow } from "./mail-digest-content.js";
import { retrySeconds } from "./mailer.js";
const lost = () =>
  Object.assign(new Error("Digest lease no longer owned."), {
    code: "LEASE_LOST",
  });
const holes = (values) => values.map(() => "?").join(",");
async function coordinate(c) {
  const [rows] = await c.execute(
    "SELECT id FROM stock_alert_digest_control WHERE id = 1 FOR UPDATE",
  );
  if (!rows.length) throw new Error("Run email digest migration 012.");
}
async function summary(c, ids) {
  for (const id of [...new Set(ids.map(Number))].sort((a, b) => a - b)) {
    await c.execute(
      "SELECT id FROM stock_alert_outbox WHERE id = ? FOR UPDATE",
      [id],
    );
    const [rows] = await c.execute(
      "SELECT status FROM stock_alert_email_deliveries WHERE outbox_id = ? FOR UPDATE",
      [id],
    );
    const status = rows.some((r) => r.status === "PENDING")
      ? "QUEUED"
      : rows.some((r) => r.status === "FAILED")
        ? "FAILED"
        : rows.some((r) => r.status === "SENT")
          ? "SENT"
          : "SKIPPED";
    await c.execute("UPDATE stock_alert_outbox SET status = ? WHERE id = ?", [
      status,
      id,
    ]);
    await c.execute(
      `UPDATE stock_alert_email_jobs SET lease_token = NULL, lease_expires_at = NULL,
    last_error_code = ?, finished_at = CASE WHEN ? = 'QUEUED' THEN NULL ELSE UTC_TIMESTAMP(3) END,
    updated_at = UTC_TIMESTAMP(3) WHERE outbox_id = ?`,
      [status === "FAILED" ? "DELIVERY_FAILED" : null, status, id],
    );
  }
}
export function createDigestRepository(db, settings) {
  const events = createMailRepository(db, settings);
  async function owned(c, digest) {
    await coordinate(c);
    const [rows] = await c.execute(
      `SELECT id FROM stock_alert_email_digests WHERE id = ? AND status = 'PROCESSING'
   AND lease_token = ? AND lease_expires_at > UTC_TIMESTAMP(3) FOR UPDATE`,
      [digest.id, digest.token],
    );
    if (!rows.length) throw lost();
    await c.execute(
      "UPDATE stock_alert_email_digests SET lease_expires_at = TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND lease_token = ?",
      [settings.leaseSeconds, digest.id, digest.token],
    );
  }
  const withLease = (digest, callback) =>
    inTransaction(db, async (c) => {
      await owned(c, digest);
      return callback(c);
    });
  async function members(c, digest) {
    const [rows] = await c.execute(
      `SELECT CAST(d.id AS CHAR) AS id, d.outbox_id, d.recipient_email, d.status, d.attempts, o.payload_json
   FROM stock_alert_email_digest_items i JOIN stock_alert_email_deliveries d ON d.id = i.delivery_id
   JOIN stock_alert_outbox o ON o.id = d.outbox_id WHERE i.digest_id = ? ORDER BY d.id`,
      [digest.id],
    );
    return rows;
  }
  async function release(c, digest, status, code = null, messageId = null) {
    await c.execute(
      `UPDATE stock_alert_email_digests SET status = ?, last_error_code = ?, smtp_message_id = ?,
   sent_at = CASE WHEN ? = 'SENT' THEN UTC_TIMESTAMP(3) ELSE NULL END,
   available_at = TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)), lease_token = NULL, lease_expires_at = NULL,
   updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND lease_token = ?`,
      [
        status,
        code,
        messageId ? String(messageId).slice(0, 255) : null,
        status,
        status === "PENDING" ? retrySeconds(digest.attempts) : 0,
        digest.id,
        digest.token,
      ],
    );
  }
  return {
    events,
    async queueEvent(job, recipients) {
      return inTransaction(db, async (c) => {
        await coordinate(c);
        const [owner] = await c.execute(
          `SELECT o.id FROM stock_alert_outbox o JOIN stock_alert_email_jobs j ON j.outbox_id = o.id
     WHERE o.id = ? AND o.status = 'PROCESSING' AND j.lease_token = ? AND j.lease_expires_at > UTC_TIMESTAMP(3) FOR UPDATE`,
          [job.id, job.token],
        );
        if (!owner.length) throw lost();
        if (!job.initialized) {
          for (const email of recipients)
            await c.execute(
              `INSERT IGNORE INTO stock_alert_email_deliveries
      (outbox_id,recipient_email,available_at,created_at,updated_at) VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
              [job.id, email],
            );
          await c.execute(
            "UPDATE stock_alert_email_jobs SET initialized = 1, updated_at = UTC_TIMESTAMP(3) WHERE outbox_id = ?",
            [job.id],
          );
        }
        const [rows] = await c.execute(
          `SELECT CAST(d.id AS CHAR) AS id, d.recipient_email FROM stock_alert_email_deliveries d
     LEFT JOIN stock_alert_email_digest_items i ON i.delivery_id = d.id
     WHERE d.outbox_id = ? AND d.status = 'PENDING' AND i.delivery_id IS NULL ORDER BY d.id FOR UPDATE`,
          [job.id],
        );
        const [clock] = await c.execute("SELECT UTC_TIMESTAMP(3) AS now_utc");
        for (const row of rows) {
          let window = digestWindow(clock[0].now_utc, settings.digestSeconds);
          let digest = null;
          // Membership freezes at first SMTP attempt. A late arrival moves to a later collection window.
          for (let turn = 0; turn < 3; turn++) {
            await c.execute(
              `INSERT IGNORE INTO stock_alert_email_digests
       (recipient_email,window_start,window_end,available_at,created_at,updated_at)
       VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
              [row.recipient_email, window.start, window.end, window.end],
            );
            const [found] = await c.execute(
              "SELECT CAST(id AS CHAR) AS id, status, attempts FROM stock_alert_email_digests WHERE recipient_email = ? AND window_start = ? FOR UPDATE",
              [row.recipient_email, window.start],
            );
            if (
              found[0]?.status === "PENDING" &&
              Number(found[0].attempts) === 0
            ) {
              digest = found[0];
              break;
            }
            window = {
              start: window.end,
              end: new Date(
                window.end.getTime() + settings.digestSeconds * 1000,
              ),
            };
          }
          if (!digest)
            throw new Error(
              "No open collection window. Retry preparation later.",
            );
          await c.execute(
            "INSERT INTO stock_alert_email_digest_items (digest_id, delivery_id, created_at) VALUES (?, ?, UTC_TIMESTAMP(3))",
            [digest.id, row.id],
          );
        }
        await summary(c, [job.id]);
      });
    },
    async claim() {
      return inTransaction(db, async (c) => {
        await coordinate(c);
        const [rows] =
          await c.execute(`SELECT *, CAST(id AS CHAR) AS digest_id_text FROM stock_alert_email_digests WHERE
    (status = 'PENDING' AND available_at <= UTC_TIMESTAMP(3)) OR
    (status = 'PROCESSING' AND lease_expires_at <= UTC_TIMESTAMP(3))
    ORDER BY available_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`);
        if (!rows[0]) return null;
        const digest = {
          ...rows[0],
          id: rows[0].digest_id_text ?? rows[0].id,
          attempts: Number(rows[0].attempts) + 1,
          token: randomUUID(),
        };
        await c.execute(
          `UPDATE stock_alert_email_digests SET status = 'PROCESSING', attempts = attempts + 1,
    lease_token = ?, lease_expires_at = TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)), updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
          [digest.token, settings.leaseSeconds, digest.id],
        );
        return digest;
      });
    },
    members: (digest) => members(db, digest),
    prepareAttempt(digest, activeIds, skipped) {
      return withLease(digest, async (c) => {
        const rows = await members(c, digest);
        const allowed = new Set(
          rows.filter((r) => r.status === "PENDING").map((r) => String(r.id)),
        );
        const classified = [...activeIds, ...skipped.keys()].map(String);
        if (
          new Set(classified).size !== classified.length ||
          classified.length !== allowed.size
        )
          throw lost();
        if (
          activeIds.some((id) => !allowed.has(String(id))) ||
          [...skipped.keys()].some((id) => !allowed.has(String(id)))
        )
          throw lost();
        for (const [id, reason] of skipped)
          await c.execute(
            "UPDATE stock_alert_email_deliveries SET status = 'SKIPPED', last_error_code = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'PENDING'",
            [reason, id],
          );
        if (activeIds.length)
          await c.execute(
            `UPDATE stock_alert_email_deliveries SET attempts = attempts + 1, updated_at = UTC_TIMESTAMP(3) WHERE id IN (${holes(activeIds)}) AND status = 'PENDING'`,
            activeIds,
          );
        if (!activeIds.length) {
          await release(c, digest, "SKIPPED", "NO_CURRENT_LOW_STOCK");
          await summary(
            c,
            rows.map((r) => r.outbox_id),
          );
        }
        return activeIds.length > 0;
      });
    },
    accepted(digest, activeIds, messageId) {
      return withLease(digest, async (c) => {
        const rows = await members(c, digest);
        const allowed = new Set(
          rows
            .filter((row) => row.status === "PENDING")
            .map((row) => String(row.id)),
        );
        if (
          new Set(activeIds.map(String)).size !== activeIds.length ||
          activeIds.some((id) => !allowed.has(String(id)))
        )
          throw lost();
        if (activeIds.length)
          await c.execute(
            `UPDATE stock_alert_email_deliveries SET status = 'SENT', sent_at = UTC_TIMESTAMP(3),
    last_error_code = NULL, smtp_message_id = ?, updated_at = UTC_TIMESTAMP(3) WHERE id IN (${holes(activeIds)}) AND status = 'PENDING'`,
            [String(messageId ?? "").slice(0, 255), ...activeIds],
          );
        await release(c, digest, "SENT", null, messageId);
        await summary(
          c,
          rows.map((r) => r.outbox_id),
        );
        return "SENT";
      });
    },
    failed(digest, activeIds, code, permanent = false) {
      return withLease(digest, async (c) => {
        const rows = await members(c, digest);
        const allowed = new Set(
          rows
            .filter((row) => row.status === "PENDING")
            .map((row) => String(row.id)),
        );
        if (
          new Set(activeIds.map(String)).size !== activeIds.length ||
          activeIds.some((id) => !allowed.has(String(id)))
        )
          throw lost();
        const status =
          permanent || digest.attempts >= settings.maxAttempts
            ? "FAILED"
            : "PENDING";
        if (activeIds.length)
          await c.execute(
            `UPDATE stock_alert_email_deliveries SET status = ?, last_error_code = ?,
    available_at = TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)), updated_at = UTC_TIMESTAMP(3)
    WHERE id IN (${holes(activeIds)}) AND status = 'PENDING'`,
            [status, code, retrySeconds(digest.attempts), ...activeIds],
          );
        await release(c, digest, status, code);
        await summary(
          c,
          rows.map((r) => r.outbox_id),
        );
        return status;
      });
    },
  };
}
export async function retryFailedDigest(db, id) {
  if (
    !/^\d{1,20}$/.test(String(id)) ||
    BigInt(id) < 1n ||
    BigInt(id) > 18446744073709551615n
  )
    throw new Error("Pass one numeric digest ID.");
  return inTransaction(db, async (c) => {
    await coordinate(c);
    const [rows] = await c.execute(
      "SELECT status FROM stock_alert_email_digests WHERE id = ? FOR UPDATE",
      [String(id)],
    );
    if (rows[0]?.status !== "FAILED")
      throw new Error("Only FAILED digests may be retried.");
    const [items] = await c.execute(
      `SELECT CAST(d.id AS CHAR) AS id, d.outbox_id FROM stock_alert_email_digest_items i JOIN stock_alert_email_deliveries d ON d.id = i.delivery_id WHERE i.digest_id = ?`,
      [String(id)],
    );
    for (const row of items)
      await c.execute(
        "UPDATE stock_alert_email_deliveries SET status = 'PENDING', attempts = 0, last_error_code = NULL, available_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'FAILED'",
        [row.id],
      );
    await c.execute(
      "UPDATE stock_alert_email_digests SET status = 'PENDING', attempts = 0, last_error_code = NULL, lease_token = NULL, lease_expires_at = NULL, available_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ?",
      [String(id)],
    );
    await summary(
      c,
      items.map((r) => r.outbox_id),
    );
  });
}