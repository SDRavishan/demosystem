import { getLowStockRecipients } from "./notification-recipients.js";
import { parseLowStockEvent } from "./mail-content.js";
import { staleEventReason } from "./mail-worker.js";
import { lowStockDigestMessage } from "./mail-digest-content.js";
import { createDigestRepository } from "./mail-digest-repository.js";
import { safeMailError, permanentRecipientFailure } from "./mailer.js";
export function createDigestWorker({
  db,
  settings,
  mailer,
  repository = createDigestRepository(db, settings),
  recipients = (code) => getLowStockRecipients(db, code),
  log = (record) => console.log(JSON.stringify(record)),
  now = () => Date.now(),
}) {
  let running = null,
    stopping = false,
    timer = null,
    started = false;
  async function prepareEvent(job) {
    const context = await repository.events.context(job);
    const stale = staleEventReason(context);
    if (stale) return repository.events.stopEvent(job, "SKIPPED", stale);
    try {
      parseLowStockEvent(job.payload_json, context);
    } catch (error) {
      return repository.events.stopEvent(job, "FAILED", safeMailError(error));
    }
    const emails = job.initialized
      ? []
      : await recipients(context.location_code);
    if (!job.initialized && !emails.length)
      return repository.events.noRecipients(job);
    return repository.queueEvent(job, emails);
  }
  async function dispatch(digest) {
    const members = await repository.members(digest);
    const pending = members.filter((row) => row.status === "PENDING");
    if (digest.attempts > settings.maxAttempts)
      return repository.failed(
        digest,
        pending.map((row) => row.id),
        "ATTEMPTS_EXHAUSTED",
        true,
      );
    const skipped = new Map(),
      byMaterial = new Map(),
      eligibility = new Map();
    for (const row of pending) {
      const context = await repository.events.context({ id: row.outbox_id });
      let reason = staleEventReason(context),
        payload;
      if (!reason) {
        try {
          payload = parseLowStockEvent(row.payload_json, context);
        } catch {
          reason = "INVALID_EMAIL_EVENT";
        }
      }
      if (!reason) {
        if (!eligibility.has(context.location_code))
          eligibility.set(
            context.location_code,
            await recipients(context.location_code),
          );
        if (
          !eligibility
            .get(context.location_code)
            .includes(digest.recipient_email)
        )
          reason = "RECIPIENT_NO_LONGER_ELIGIBLE";
      }
      if (reason) {
        skipped.set(row.id, reason);
        continue;
      }
      const key = `${context.location_code}:${context.material_code}`,
        old = byMaterial.get(key);
      if (old && Number(old.row.outbox_id) >= Number(row.outbox_id)) {
        skipped.set(row.id, "SUPERSEDED_ALERT");
        continue;
      }
      if (old) skipped.set(old.row.id, "SUPERSEDED_ALERT");
      byMaterial.set(key, { row, context, payload });
    }
    const active = [...byMaterial.values()],
      ids = active.map((item) => item.row.id);
    if (!(await repository.prepareAttempt(digest, ids, skipped)))
      return "SKIPPED";
    let info;
    try {
      info = await mailer.sendMail(
        lowStockDigestMessage({ digest, rows: active, settings }),
      );
      const accepted = (info?.accepted ?? []).map((value) =>
        String(typeof value === "object" ? value.address : value).toLowerCase(),
      );
      if (!accepted.includes(digest.recipient_email.toLowerCase()))
        throw Object.assign(new Error("Recipient not accepted."), {
          code: "SMTP_NOT_ACCEPTED",
        });
    } catch (error) {
      const code = safeMailError(error),
        status = await repository.failed(
          digest,
          ids,
          code,
          permanentRecipientFailure(error),
        );
      log({
        event: "digest_attempt_failed",
        digestId: String(digest.id),
        code,
      });
      return status;
    }
    // SMTP and SQL cannot be committed together. A lost acknowledgement can cause
    // a duplicate on lease recovery; stable Message-ID is not an exactly-once promise.
    await repository.accepted(digest, ids, info.messageId);
    log({
      event: "digest_smtp_accepted",
      digestId: String(digest.id),
      materialRows: active.length,
    });
    return "SENT";
  }
  async function run() {
    if (!settings.enabled || stopping) return "DISABLED";
    const prepareUntil = now() + 20000;
    for (
      let i = 0;
      i < (settings.prepareLimit ?? 100) && !stopping && now() < prepareUntil;
      i++
    ) {
      const job = await repository.events.claim();
      if (!job) break;
      try {
        await prepareEvent(job);
      } catch (error) {
        if (error.code !== "LEASE_LOST") throw error;
      }
    }
    let result = "IDLE";
    for (let i = 0; i < settings.batchSize && !stopping; i++) {
      const digest = await repository.claim();
      if (!digest) break;
      try {
        result = await dispatch(digest);
      } catch (error) {
        if (error.code === "LEASE_LOST") result = "LEASE_LOST";
        else throw error;
      }
    }
    return result;
  }
  function tick() {
    if (running) return running;
    running = run()
      .catch((error) => {
        log({ event: "digest_worker_error", code: safeMailError(error) });
        return "ERROR";
      })
      .finally(() => {
        running = null;
      });
    return running;
  }
  function schedule() {
    if (stopping) return;
    timer = setTimeout(async () => {
      await tick();
      schedule();
    }, settings.intervalMs);
    timer.unref?.();
  }
  return {
    tick,
    start() {
      if (started || !settings.enabled) return;
      started = true;
      timer = setTimeout(async () => {
        await tick();
        schedule();
      }, 0);
      timer.unref?.();
    },
    async stop() {
      stopping = true;
      clearTimeout(timer);
      if (running) await running;
    },
  };
}