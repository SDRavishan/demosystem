import { getLowStockRecipients } from "./notification-recipients.js";
import { parseLowStockEvent, lowStockMessage } from "./mail-content.js";
import { safeMailError, permanentRecipientFailure } from "./mailer.js";
import { createMailRepository } from "./mail-repository.js";
export function staleEventReason(context) {
  if (
    !context ||
    !context.location_active ||
    context.current_quantity === null ||
    context.current_quantity === undefined ||
    !context.current_unit ||
    context.minimum_stock === null
  )
    return "STOCK_UNAVAILABLE";
  if (context.superseded) return "SUPERSEDED_ALERT";
  if (Number(context.current_quantity) >= Number(context.minimum_stock))
    return "STOCK_RECOVERED";
  if (context.current_unit !== context.transaction_unit) return "UNIT_CHANGED";
  return null;
}
export function createMailWorker({
  db,
  settings,
  mailer,
  repository = createMailRepository(db, settings),
  recipients = (code) => getLowStockRecipients(db, code),
  log = (record) => console.log(JSON.stringify(record)),
  now = () => Date.now(),
}) {
  let stopping = false,
    timer = null,
    running = null,
    started = false;
  async function processJob(job) {
    let context = await repository.context(job);
    const stale = staleEventReason(context);
    if (stale) return repository.stopEvent(job, "SKIPPED", stale);
    let payload;
    try {
      payload = parseLowStockEvent(job.payload_json, context);
    } catch (error) {
      return repository.stopEvent(job, "FAILED", safeMailError(error));
    }
    if (!job.initialized) {
      const emails = await recipients(context.location_code);
      if (!emails.length) return repository.noRecipients(job);
      await repository.initialize(job, emails);
    }
    const deliveries = await repository.deliveries(job);
    let attempted = 0;
    const deadline = now() + 30000;
    for (const delivery of deliveries) {
      if (stopping || attempted >= settings.batchSize || now() >= deadline)
        break;
      if (
        delivery.status !== "PENDING" ||
        new Date(delivery.available_at).getTime() > now()
      )
        continue;
      // Recheck current stock and current recipient membership before each envelope.
      context = await repository.context(job);
      const changed = staleEventReason(context);
      if (changed) return repository.stopEvent(job, "SKIPPED", changed);
      if (
        !(await recipients(context.location_code)).includes(
          delivery.recipient_email,
        )
      ) {
        await repository.skipDelivery(job, delivery);
        continue;
      }
      const active = await repository.beginDelivery(job, delivery);
      if (!active) continue;
      attempted++;
      let info;
      try {
        info = await mailer.sendMail(
          lowStockMessage({
            id: job.id,
            payload,
            context,
            recipient: active.recipient_email,
            settings,
          }),
        );
        const accepted = (info?.accepted ?? []).map((value) =>
          String(
            typeof value === "object" ? value.address : value,
          ).toLowerCase(),
        );
        if (!accepted.includes(active.recipient_email.toLowerCase()))
          throw Object.assign(
            new Error("SMTP did not accept this recipient."),
            { code: "SMTP_NOT_ACCEPTED" },
          );
      } catch (error) {
        const code = safeMailError(error);
        await repository.failed(
          job,
          active,
          code,
          permanentRecipientFailure(error),
        );
        log({ event: "email_attempt_failed", outboxId: job.id, code });
        continue;
      }
      // A DB failure here leaves the lease to expire. SMTP may already have accepted
      // the email, so SMTP delivery is at-least-once, never exactly-once.
      await repository.sent(job, active, info.messageId);
      log({ event: "email_smtp_accepted", outboxId: job.id });
    }
    return repository.finish(job);
  }
  async function run() {
    if (!settings.enabled || stopping) return "DISABLED";
    const job = await repository.claim();
    if (!job) return "IDLE";
    try {
      return await processJob(job);
    } catch (error) {
      if (error.code === "LEASE_LOST") return "LEASE_LOST";
      throw error;
    }
  }
  function tick() {
    if (running) return running;
    running = run()
      .catch((error) => {
        log({ event: "email_worker_error", code: safeMailError(error) });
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
      stopping = false;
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