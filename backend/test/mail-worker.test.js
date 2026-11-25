import { test } from "node:test";
import assert from "node:assert/strict";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_mail_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createMailWorker, staleEventReason } =
  await import("../src/mail-worker.js");
import { retrySeconds } from "../src/mailer.js";
const context = () => ({
  transaction_id: 1,
  location_code: "LOC-001",
  location_name: "Warehouse",
  location_active: 1,
  material_code: "M001",
  material_name: "Cotton",
  transaction_unit: "m",
  current_unit: "m",
  event_quantity: "10.125",
  current_quantity: "10.125",
  minimum_stock: "50.000",
  event_at: "2026-11-24T12:00:00.000Z",
  superseded: 0,
});
const payload = () => ({
  event: "LOW_STOCK",
  locationCode: "LOC-001",
  materialCode: "M001",
  materialName: "Cotton",
  quantity: 10.125,
  minimumStock: 50,
  unit: "m",
  transactionId: "TXN-000001",
});
function fixture({
  emails = [
    "admin@example.test",
    "store@example.test",
    "production@example.test",
  ],
  batchSize = 10,
  maxAttempts = 6,
  enabled = true,
} = {}) {
  let clock = Date.parse("2026-11-24T13:00:00Z"),
    token = 0;
  const settings = {
    enabled,
    batchSize,
    maxAttempts,
    leaseSeconds: 300,
    intervalMs: 15000,
    fromName: "Sumithra",
    fromEmail: "sender@example.test",
    messageDomain: "example.test",
  };
  const state = {
    status: "PENDING",
    initialized: false,
    attempts: 0,
    availableAt: 0,
    leaseUntil: 0,
    token: null,
    context: context(),
    payload: payload(),
    deliveries: [],
    eligible: emails,
    sent: [],
    log: [],
    claims: 0,
  };
  const owned = (job) => {
    if (
      state.token !== job.token ||
      state.status !== "PROCESSING" ||
      state.leaseUntil <= clock
    )
      throw Object.assign(new Error("lost"), { code: "LEASE_LOST" });
    state.leaseUntil = clock + 300000;
  };
  const repo = {
    async claim() {
      state.claims++;
      if (!(
        (state.status === "PENDING" && state.availableAt <= clock) ||
        (state.status === "PROCESSING" && state.leaseUntil <= clock)
      ))
        return null;
      state.status = "PROCESSING";
      state.attempts++;
      state.token = String(++token);
      state.leaseUntil = clock + 300000;
      return {
        id: 1,
        token: state.token,
        initialized: state.initialized,
        attempts: state.attempts,
        payload_json: state.payload,
      };
    },
    async context() {
      return structuredClone(state.context);
    },
    async initialize(job, recipients) {
      owned(job);
      state.deliveries = recipients.map((recipient_email, i) => ({
        id: i + 1,
        recipient_email,
        status: "PENDING",
        attempts: 0,
        available_at: new Date(clock),
      }));
      state.initialized = true;
    },
    async deliveries() {
      return structuredClone(state.deliveries);
    },
    async beginDelivery(job, delivery) {
      owned(job);
      const d = state.deliveries.find((d) => d.id === delivery.id);
      if (d.status !== "PENDING" || d.available_at.getTime() > clock)
        return null;
      if (d.attempts >= maxAttempts) {
        d.status = "FAILED";
        return null;
      }
      d.attempts++;
      return { ...d };
    },
    async sent(job, delivery, id) {
      owned(job);
      if (state.failAck) throw new Error("database ack lost");
      const d = state.deliveries.find((d) => d.id === delivery.id);
      d.status = "SENT";
      d.messageId = id;
    },
    async failed(job, delivery, code, permanent) {
      owned(job);
      const d = state.deliveries.find((d) => d.id === delivery.id);
      d.status = permanent || d.attempts >= maxAttempts ? "FAILED" : "PENDING";
      d.code = code;
      d.available_at = new Date(clock + retrySeconds(d.attempts) * 1000);
    },
    async skipDelivery(job, delivery) {
      owned(job);
      state.deliveries.find((d) => d.id === delivery.id).status = "SKIPPED";
    },
    async stopEvent(job, status, code) {
      owned(job);
      for (const d of state.deliveries)
        if (d.status === "PENDING") d.status = "SKIPPED";
      state.status = status;
      state.code = code;
      state.token = null;
      return status;
    },
    async noRecipients(job) {
      owned(job);
      state.status = job.attempts >= maxAttempts ? "FAILED" : "PENDING";
      state.availableAt = clock + retrySeconds(job.attempts) * 1000;
      state.code = "NO_RECIPIENTS";
      state.token = null;
      return state.status;
    },
    async finish(job) {
      owned(job);
      state.status = state.deliveries.some((d) => d.status === "PENDING")
        ? "PENDING"
        : state.deliveries.some((d) => d.status === "FAILED")
          ? "FAILED"
          : state.deliveries.some((d) => d.status === "SENT")
            ? "SENT"
            : "SKIPPED";
      if (state.status === "PENDING")
        state.availableAt = Math.min(
          ...state.deliveries
            .filter((d) => d.status === "PENDING")
            .map((d) => d.available_at.getTime()),
        );
      state.token = null;
      return state.status;
    },
  };
  const mailer = {
    async sendMail(message) {
      state.sent.push(message);
      if (state.sendHook) return state.sendHook(message);
      return { accepted: message.envelope.to, messageId: message.messageId };
    },
  };
  const dependencies = {
    settings,
    mailer,
    repository: repo,
    recipients: async () => state.eligible,
    log: (entry) => state.log.push(entry),
    now: () => clock,
  };
  return {
    state,
    repo,
    settings,
    mailer,
    worker: createMailWorker(dependencies),
    newWorker: () => createMailWorker(dependencies),
    advance: (ms) => {
      clock += ms;
    },
  };
}
test("disabled sending never claims events or sends mail", async () => {
  const f = fixture({ enabled: false });
  assert.equal(await f.worker.tick(), "DISABLED");
  assert.equal(f.state.claims, 0);
  assert.equal(f.state.sent.length, 0);
});
test("all three intended recipients receive separate envelopes", async () => {
  const f = fixture();
  assert.equal(await f.worker.tick(), "SENT");
  assert.equal(f.state.sent.length, 3);
  assert.ok(f.state.sent.every((m) => m.envelope.to.length === 1));
  assert.ok(f.state.deliveries.every((d) => d.status === "SENT"));
  assert.equal(await f.worker.tick(), "IDLE");
  assert.equal(f.state.sent.length, 3);
});
test("one temporary SMTP failure retries only its recipient", async () => {
  const f = fixture();
  let failing = true;
  f.state.sendHook = (message) => {
    if (failing && message.envelope.to[0] === "store@example.test")
      throw Object.assign(new Error("private password and recipient"), {
        code: "ECONNRESET",
      });
    return { accepted: message.envelope.to, messageId: message.messageId };
  };
  assert.equal(await f.worker.tick(), "PENDING");
  assert.equal(f.state.deliveries[0].status, "SENT");
  assert.equal(f.state.deliveries[1].status, "PENDING");
  assert.equal(f.state.deliveries[2].status, "SENT");
  failing = false;
  f.advance(31000);
  assert.equal(await f.worker.tick(), "SENT");
  assert.equal(
    f.state.sent.filter((m) => m.envelope.to[0] === "admin@example.test")
      .length,
    1,
  );
  assert.equal(
    f.state.sent.filter((m) => m.envelope.to[0] === "store@example.test")
      .length,
    2,
  );
  assert.doesNotMatch(
    JSON.stringify(f.state.log),
    /private password|@example.test/,
  );
});
test("permanent RCPT error stops that recipient without resending accepted recipients", async () => {
  const f = fixture();
  f.state.sendHook = (m) => {
    if (m.envelope.to[0] === "store@example.test")
      throw Object.assign(new Error("rejected"), {
        responseCode: 550,
        command: "RCPT TO",
      });
    return { accepted: m.envelope.to };
  };
  assert.equal(await f.worker.tick(), "FAILED");
  assert.deepEqual(
    f.state.deliveries.map((d) => d.status),
    ["SENT", "FAILED", "SENT"],
  );
  assert.equal(await f.worker.tick(), "IDLE");
});
test("SMTP auth errors retry with a bounded attempt limit", async () => {
  const f = fixture({ emails: ["one@example.test"], maxAttempts: 2 });
  f.state.sendHook = () => {
    throw Object.assign(new Error("secret"), { code: "EAUTH" });
  };
  assert.equal(await f.worker.tick(), "PENDING");
  f.advance(31000);
  assert.equal(await f.worker.tick(), "FAILED");
  assert.equal(f.state.deliveries[0].attempts, 2);
  assert.equal(f.state.sent.length, 2);
});
test("no valid recipients retries then fails visibly instead of falsely marking SENT", async () => {
  const f = fixture({ emails: [], maxAttempts: 2 });
  assert.equal(await f.worker.tick(), "PENDING");
  assert.equal(f.state.initialized, false);
  f.advance(31000);
  assert.equal(await f.worker.tick(), "FAILED");
  assert.equal(f.state.code, "NO_RECIPIENTS");
  assert.equal(f.state.sent.length, 0);
});
test("adding an eligible recipient before retry initializes the waiting event", async () => {
  const f = fixture({ emails: [] });
  await f.worker.tick();
  f.state.eligible = ["new@example.test"];
  f.advance(31000);
  assert.equal(await f.worker.tick(), "SENT");
  assert.equal(f.state.sent.length, 1);
});
for (const [change, reason] of [
  [{ current_quantity: "50.000" }, "STOCK_RECOVERED"],
  [{ current_quantity: "60.000" }, "STOCK_RECOVERED"],
  [{ superseded: 1 }, "SUPERSEDED_ALERT"],
  [{ location_active: 0 }, "STOCK_UNAVAILABLE"],
  [{ current_quantity: null }, "STOCK_UNAVAILABLE"],
  [{ current_unit: "pcs" }, "UNIT_CHANGED"],
])
  test(
    "stale alert skips before SMTP: " + reason + JSON.stringify(change),
    async () => {
      const f = fixture();
      Object.assign(f.state.context, change);
      assert.equal(await f.worker.tick(), "SKIPPED");
      assert.equal(f.state.code, reason);
      assert.equal(f.state.sent.length, 0);
    },
  );
test("missing context skips safely", () =>
  assert.equal(staleEventReason(null), "STOCK_UNAVAILABLE"));
test("invalid event payload fails with no external delivery", async () => {
  const f = fixture();
  f.state.payload = "invalid JSON";
  assert.equal(await f.worker.tick(), "FAILED");
  assert.equal(f.state.code, "INVALID_EMAIL_EVENT");
  assert.equal(f.state.sent.length, 0);
});
test("recipient role/location change is rechecked before delivery", async () => {
  const f = fixture({ batchSize: 1 });
  assert.equal(await f.worker.tick(), "PENDING");
  f.state.eligible = ["admin@example.test", "production@example.test"];
  assert.equal(await f.worker.tick(), "SENT");
  assert.equal(f.state.deliveries[1].status, "SKIPPED");
  assert.equal(f.state.sent.length, 2);
});
test("stock recovery between batches prevents remaining outdated messages", async () => {
  const f = fixture({ batchSize: 1 });
  await f.worker.tick();
  f.state.context.current_quantity = "80.000";
  assert.equal(await f.worker.tick(), "SKIPPED");
  assert.equal(f.state.sent.length, 1);
  assert.equal(f.state.deliveries[0].status, "SENT");
  assert.equal(f.state.deliveries[1].status, "SKIPPED");
});
test("batch limit resumes persisted recipient rows without resending SENT rows", async () => {
  const f = fixture({ batchSize: 1 });
  assert.equal(await f.worker.tick(), "PENDING");
  assert.equal(await f.worker.tick(), "PENDING");
  assert.equal(await f.worker.tick(), "SENT");
  assert.equal(f.state.sent.length, 3);
  assert.equal(new Set(f.state.sent.map((m) => m.envelope.to[0])).size, 3);
});
test("a new worker resumes the durable partial event", async () => {
  const f = fixture({ batchSize: 1 });
  await f.worker.tick();
  assert.equal(await f.newWorker().tick(), "PENDING");
  assert.equal(await f.newWorker().tick(), "SENT");
  assert.equal(f.state.sent.length, 3);
});
test("simultaneous tick calls share one active run", async () => {
  const f = fixture({ emails: ["one@example.test"] });
  let release;
  f.state.sendHook = (m) =>
    new Promise((resolve) => {
      release = () => resolve({ accepted: m.envelope.to });
    });
  const first = f.worker.tick(),
    second = f.worker.tick();
  assert.equal(first, second);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.state.claims, 1);
  release();
  assert.equal(await first, "SENT");
  assert.equal(f.state.sent.length, 1);
});
test("competing workers do not claim a non-expired active event", async () => {
  const f = fixture({ emails: ["one@example.test"] });
  let release;
  f.state.sendHook = (m) =>
    new Promise((resolve) => {
      release = () => resolve({ accepted: m.envelope.to });
    });
  const first = f.worker.tick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await f.newWorker().tick(), "IDLE");
  release();
  assert.equal(await first, "SENT");
  assert.equal(f.state.sent.length, 1);
});
test("DB failure after SMTP acceptance waits for lease recovery; ambiguous delivery can repeat", async () => {
  const f = fixture({ emails: ["one@example.test"] });
  f.state.failAck = true;
  assert.equal(await f.worker.tick(), "ERROR");
  assert.equal(f.state.status, "PROCESSING");
  assert.equal(f.state.sent.length, 1);
  assert.equal(await f.newWorker().tick(), "IDLE");
  f.state.failAck = false;
  f.advance(301000);
  assert.equal(await f.newWorker().tick(), "SENT");
  assert.equal(f.state.sent.length, 2);
  assert.equal(f.state.sent[0].messageId, f.state.sent[1].messageId);
});
test("lease loss before SMTP stops delivery", async () => {
  const f = fixture();
  f.repo.beginDelivery = async () => {
    throw Object.assign(new Error("lost"), { code: "LEASE_LOST" });
  };
  assert.equal(await f.worker.tick(), "LEASE_LOST");
  assert.equal(f.state.sent.length, 0);
});
test("SMTP result without this recipient acceptance is not success", async () => {
  const f = fixture({ emails: ["one@example.test"] });
  f.state.sendHook = () => ({ accepted: ["another@example.test"] });
  assert.equal(await f.worker.tick(), "PENDING");
  assert.equal(f.state.deliveries[0].code, "SMTP_NOT_ACCEPTED");
});
test("crash-attempt exhaustion is terminal without another SMTP attempt", async () => {
  const f = fixture({ emails: ["one@example.test"], maxAttempts: 2 });
  await f.repo.initialize(await f.repo.claim(), f.state.eligible);
  f.state.deliveries[0].attempts = 2;
  f.state.status = "PENDING";
  assert.equal(await f.worker.tick(), "FAILED");
  assert.equal(f.state.sent.length, 0);
});
test("stop prevents a new claim", async () => {
  const f = fixture();
  await f.worker.stop();
  assert.equal(await f.worker.tick(), "DISABLED");
  assert.equal(f.state.claims, 0);
});