import { test } from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_digest_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createDigestWorker } = await import("../src/mail-digest-worker.js");
const { digestWindow, lowStockDigestMessage } =
  await import("../src/mail-digest-content.js");
const { retrySeconds } = await import("../src/mailer.js");
const { readMailConfig } = await import("../src/mail-config.js");
function fixture({ enabled = true, batchSize = 10, maxAttempts = 6 } = {}) {
  let clock = Date.parse("2026-11-25T10:00:00Z"),
    token = 0;
  const settings = {
    enabled,
    batchSize,
    maxAttempts,
    digestSeconds: 300,
    prepareLimit: 100,
    intervalMs: 15000,
    leaseSeconds: 300,
    fromName: "Sumithra",
    fromEmail: "sender@example.test",
    messageDomain: "example.test",
  };
  const state = {
    events: [],
    deliveries: [],
    digests: [],
    sent: [],
    logs: [],
    failAck: false,
    scopes: {
      "admin@example.test": ["ALL"],
      "store1@example.test": ["LOC-001"],
      "production1@example.test": ["LOC-001"],
      "store2@example.test": ["LOC-002"],
    },
  };
  const eligible = (code) =>
    Object.entries(state.scopes)
      .filter(([, scope]) => scope.includes("ALL") || scope.includes(code))
      .map(([email]) => email);
  function addEvent({
    location = "LOC-001",
    material = "M001",
    quantity = 10,
    minimum = 50,
    context = {},
    payload = {},
    status = "PENDING",
    initialized = false,
  } = {}) {
    const id = state.events.length + 1,
      e = {
        id,
        status,
        initialized,
        attempts: 0,
        availableAt: 0,
        token: null,
        leaseUntil: 0,
      };
    e.context = {
      transaction_id: id,
      location_code: location,
      location_name: location,
      location_active: 1,
      material_code: material,
      material_name: material + " Cotton",
      transaction_unit: "m",
      current_unit: "m",
      event_quantity: String(quantity),
      current_quantity: String(quantity),
      minimum_stock: String(minimum),
      event_at: new Date(clock).toISOString(),
      superseded: 0,
      ...context,
    };
    e.payload_json = {
      event: "LOW_STOCK",
      locationCode: location,
      materialCode: material,
      materialName: e.context.material_name,
      quantity,
      minimumStock: minimum,
      unit: "m",
      transactionId: `TXN-${String(id).padStart(6, "0")}`,
      ...payload,
    };
    state.events.push(e);
    return e;
  }
  const summarize = () => {
    for (const e of state.events) {
      const rows = state.deliveries.filter((d) => d.outbox_id === e.id);
      if (rows.length)
        e.status = rows.some((d) => d.status === "PENDING")
          ? "QUEUED"
          : rows.some((d) => d.status === "FAILED")
            ? "FAILED"
            : rows.some((d) => d.status === "SENT")
              ? "SENT"
              : "SKIPPED";
    }
  };
  const owned = (digest) => {
    const d = state.digests.find((d) => d.id === digest.id);
    if (
      !d ||
      d.token !== digest.token ||
      d.status !== "PROCESSING" ||
      d.leaseUntil <= clock
    )
      throw Object.assign(new Error("lost"), { code: "LEASE_LOST" });
    d.leaseUntil = clock + 300000;
    return d;
  };
  const repo = {
    events: {
      async claim() {
        const e = state.events.find(
          (e) => e.status === "PENDING" && e.availableAt <= clock,
        );
        if (!e) return null;
        e.status = "PROCESSING";
        e.attempts++;
        e.token = String(++token);
        e.leaseUntil = clock + 300000;
        return structuredClone(e);
      },
      async context(job) {
        return structuredClone(
          state.events.find((e) => e.id === job.id)?.context ?? null,
        );
      },
      async stopEvent(job, status, code) {
        const e = state.events.find((e) => e.id === job.id);
        e.status = status;
        e.code = code;
        for (const d of state.deliveries.filter(
          (d) => d.outbox_id === job.id && d.status === "PENDING",
        ))
          d.status = "SKIPPED";
        return status;
      },
      async noRecipients(job) {
        const e = state.events.find((e) => e.id === job.id);
        e.status = e.attempts >= maxAttempts ? "FAILED" : "PENDING";
        e.availableAt = clock + retrySeconds(e.attempts) * 1000;
        return e.status;
      },
    },
    async queueEvent(job, emails) {
      const e = state.events.find((e) => e.id === job.id);
      if (e.token !== job.token)
        throw Object.assign(new Error("lost"), { code: "LEASE_LOST" });
      if (!job.initialized)
        for (const email of emails)
          if (
            !state.deliveries.some(
              (d) => d.outbox_id === job.id && d.recipient_email === email,
            )
          )
            state.deliveries.push({
              id: state.deliveries.length + 1,
              outbox_id: job.id,
              recipient_email: email,
              status: "PENDING",
              attempts: 0,
            });
      e.initialized = true;
      for (const row of state.deliveries.filter(
        (d) => d.outbox_id === job.id && d.status === "PENDING" && !d.digest_id,
      )) {
        let window = digestWindow(new Date(clock), 300);
        let target;
        for (let turn = 0; turn < 3; turn++) {
          target = state.digests.find(
            (d) =>
              d.recipient_email === row.recipient_email &&
              d.window_start.getTime() === window.start.getTime(),
          );
          if (!target) {
            target = {
              id: state.digests.length + 1,
              recipient_email: row.recipient_email,
              window_start: window.start,
              window_end: window.end,
              availableAt: window.end.getTime(),
              status: "PENDING",
              attempts: 0,
              token: null,
              leaseUntil: 0,
            };
            state.digests.push(target);
          }
          if (target.status === "PENDING" && target.attempts === 0) break;
          window = {
            start: window.end,
            end: new Date(window.end.getTime() + 300000),
          };
        }
        row.digest_id = target.id;
      }
      summarize();
    },
    async claim() {
      const d = state.digests.find(
        (d) =>
          (d.status === "PENDING" && d.availableAt <= clock) ||
          (d.status === "PROCESSING" && d.leaseUntil <= clock),
      );
      if (!d) return null;
      d.status = "PROCESSING";
      d.attempts++;
      d.token = String(++token);
      d.leaseUntil = clock + 300000;
      return structuredClone(d);
    },
    async members(digest) {
      return state.deliveries
        .filter((d) => d.digest_id === digest.id)
        .map((d) => ({
          ...d,
          payload_json: state.events.find((e) => e.id === d.outbox_id)
            .payload_json,
        }));
    },
    async prepareAttempt(digest, ids, skipped) {
      const dg = owned(digest);
      for (const [id, reason] of skipped) {
        const row = state.deliveries.find((d) => d.id === id);
        row.status = "SKIPPED";
        row.code = reason;
      }
      for (const id of ids)
        state.deliveries.find((d) => d.id === id).attempts++;
      if (!ids.length) {
        dg.status = "SKIPPED";
        dg.token = null;
        summarize();
      }
      return ids.length > 0;
    },
    async accepted(digest, ids, messageId) {
      const dg = owned(digest);
      if (state.failAck) throw new Error("DB acknowledgement lost");
      for (const id of ids) {
        const row = state.deliveries.find((d) => d.id === id);
        row.status = "SENT";
        row.messageId = messageId;
      }
      dg.status = "SENT";
      dg.messageId = messageId;
      dg.token = null;
      summarize();
      return "SENT";
    },
    async failed(digest, ids, code, permanent) {
      const dg = owned(digest),
        status =
          permanent || digest.attempts >= maxAttempts ? "FAILED" : "PENDING";
      for (const id of ids) {
        const row = state.deliveries.find((d) => d.id === id);
        row.status = status;
        row.code = code;
      }
      dg.status = status;
      dg.code = code;
      dg.availableAt = clock + retrySeconds(dg.attempts) * 1000;
      dg.token = null;
      summarize();
      return status;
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
    repository: repo,
    mailer,
    recipients: async (code) => eligible(code),
    log: (r) => state.logs.push(r),
    now: () => clock,
  };
  return {
    state,
    settings,
    repo,
    addEvent,
    advance: (ms) => (clock += ms),
    worker: createDigestWorker(dependencies),
    newWorker: () => createDigestWorker(dependencies),
  };
}
test("default collection window is five minutes", () =>
  assert.equal(readMailConfig({}).digestSeconds, 300));
for (const value of ["0", "59", "3601", "bad"])
  test("invalid digest window setting rejects " + value, () =>
    assert.throws(() => readMailConfig({ MAIL_DIGEST_SECONDS: value }), {
      code: "MAIL_CONFIGURATION_ERROR",
    }),
  );
test("window aligns to fixed UTC boundaries including edge times", () => {
  const w = digestWindow("2026-11-25T10:04:59.999Z");
  assert.equal(w.start.toISOString(), "2026-11-25T10:00:00.000Z");
  assert.equal(w.end.toISOString(), "2026-11-25T10:05:00.000Z");
  assert.equal(
    digestWindow(w.end).start.toISOString(),
    "2026-11-25T10:05:00.000Z",
  );
});
test("disabled delivery never prepares or sends", async () => {
  const f = fixture({ enabled: false });
  f.addEvent();
  assert.equal(await f.worker.tick(), "DISABLED");
  assert.equal(f.state.events[0].status, "PENDING");
  assert.equal(f.state.sent.length, 0);
});
test("ten materials in one location become three emails, one per eligible recipient", async () => {
  const f = fixture();
  for (let i = 1; i <= 10; i++)
    f.addEvent({ material: `M${String(i).padStart(3, "0")}` });
  assert.equal(await f.worker.tick(), "IDLE");
  assert.equal(f.state.sent.length, 0);
  assert.equal(f.state.digests.length, 3);
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 3);
  assert.ok(
    f.state.sent.every((m) => m.subject === "Low stock summary: 10 materials"),
  );
  assert.ok(f.state.events.every((e) => e.status === "SENT"));
  assert.ok(f.state.deliveries.every((d) => d.status === "SENT"));
  await f.worker.tick();
  assert.equal(f.state.sent.length, 3);
});
test("Admin digest includes all locations while managers stay within location", async () => {
  const f = fixture();
  f.addEvent({ location: "LOC-001", material: "M001" });
  f.addEvent({ location: "LOC-002", material: "M002" });
  await f.worker.tick();
  f.advance(300000);
  await f.worker.tick();
  const byEmail = Object.fromEntries(
    f.state.sent.map((m) => [m.envelope.to[0], m]),
  );
  assert.match(byEmail["admin@example.test"].text, /LOC-001/);
  assert.match(byEmail["admin@example.test"].text, /LOC-002/);
  assert.doesNotMatch(byEmail["store1@example.test"].text, /LOC-002/);
  assert.doesNotMatch(byEmail["production1@example.test"].text, /LOC-002/);
  assert.doesNotMatch(byEmail["store2@example.test"].text, /LOC-001/);
  assert.ok(
    f.state.sent.every(
      (m) =>
        m.envelope.to.length === 1 && m.cc === undefined && m.bcc === undefined,
    ),
  );
});
test("alerts prepared in the same window append to the unsent digest", async () => {
  const f = fixture();
  f.addEvent();
  await f.worker.tick();
  f.advance(120000);
  f.addEvent({ material: "M002" });
  await f.worker.tick();
  assert.equal(f.state.digests.length, 3);
  f.advance(180000);
  await f.worker.tick();
  assert.ok(f.state.sent.every((m) => m.subject.includes("2 materials")));
});
test("an alert arriving after a boundary waits for the next digest window", async () => {
  const f = fixture();
  f.addEvent();
  await f.worker.tick();
  f.advance(300000);
  f.addEvent({ material: "M002" });
  await f.worker.tick();
  assert.equal(f.state.sent.length, 3);
  assert.ok(f.state.sent.every((m) => m.subject.includes("1 material")));
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 6);
});
test("stock recovered before send is removed from each digest", async () => {
  const f = fixture();
  const e = f.addEvent();
  f.addEvent({ material: "M002" });
  await f.worker.tick();
  e.context.current_quantity = "50";
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 3);
  assert.ok(
    f.state.sent.every(
      (m) => !m.text.includes("M001") && m.text.includes("M002"),
    ),
  );
  assert.ok(
    f.state.deliveries
      .filter((d) => d.outbox_id === e.id)
      .every((d) => d.status === "SKIPPED"),
  );
});
test("an entirely recovered digest is skipped without sending an empty email", async () => {
  const f = fixture();
  const e = f.addEvent();
  await f.worker.tick();
  e.context.current_quantity = "60";
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 0);
  assert.ok(f.state.digests.every((d) => d.status === "SKIPPED"));
});
test("latest stock levels are read at sending time", async () => {
  const f = fixture();
  const e = f.addEvent();
  await f.worker.tick();
  e.context.current_quantity = "3.125";
  f.advance(300000);
  await f.worker.tick();
  assert.ok(f.state.sent.every((m) => m.text.includes("3.125 m")));
});
test("recipient reassignment is rechecked before sending", async () => {
  const f = fixture();
  f.addEvent({ location: "LOC-001" });
  await f.worker.tick();
  f.state.scopes["store1@example.test"] = ["LOC-002"];
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 2);
  assert.ok(
    !f.state.sent.some((m) => m.envelope.to[0] === "store1@example.test"),
  );
});
test("Admin demotion cannot leak another location through an already queued digest", async () => {
  const f = fixture();
  f.addEvent({ location: "LOC-001", material: "M001" });
  f.addEvent({ location: "LOC-002", material: "M002" });
  await f.worker.tick();
  f.state.scopes["admin@example.test"] = ["LOC-001"];
  f.advance(300000);
  await f.worker.tick();
  const m = f.state.sent.find((m) => m.envelope.to[0] === "admin@example.test");
  assert.match(m.text, /LOC-001/);
  assert.doesNotMatch(m.text, /LOC-002/);
});
test("deactivated or changed-email recipient is skipped", async () => {
  const f = fixture();
  f.addEvent();
  await f.worker.tick();
  delete f.state.scopes["production1@example.test"];
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 2);
});
test("one failed digest retries without resending other recipients", async () => {
  const f = fixture();
  f.addEvent();
  f.addEvent({ material: "M002" });
  await f.worker.tick();
  let fail = true;
  f.state.sendHook = (m) => {
    if (fail && m.envelope.to[0] === "store1@example.test")
      throw Object.assign(new Error("private"), { code: "ECONNRESET" });
    return { accepted: m.envelope.to, messageId: m.messageId };
  };
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 3);
  fail = false;
  f.advance(31000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 4);
  assert.equal(
    f.state.sent.filter((m) => m.envelope.to[0] === "admin@example.test")
      .length,
    1,
  );
  assert.equal(
    f.state.sent.filter((m) => m.envelope.to[0] === "production1@example.test")
      .length,
    1,
  );
});
test("failed digest does not absorb alerts from a later collection window", async () => {
  const f = fixture({ maxAttempts: 2 });
  f.state.scopes = { "admin@example.test": ["ALL"] };
  f.addEvent();
  await f.worker.tick();
  f.state.sendHook = () => {
    throw Object.assign(new Error("auth"), { code: "EAUTH" });
  };
  f.advance(300000);
  await f.worker.tick();
  f.addEvent({ material: "M002" });
  await f.worker.tick();
  assert.equal(f.state.digests.length, 2);
  assert.equal(f.state.deliveries.find((d) => d.outbox_id === 2).digest_id, 2);
  assert.equal(f.state.deliveries.find((d) => d.outbox_id === 1).digest_id, 1);
});
test("stock recovery is rechecked on retry and can remove all rows", async () => {
  const f = fixture();
  f.state.scopes = { "admin@example.test": ["ALL"] };
  const e = f.addEvent();
  await f.worker.tick();
  f.state.sendHook = () => {
    throw Object.assign(new Error("network"), { code: "ECONNRESET" });
  };
  f.advance(300000);
  await f.worker.tick();
  e.context.current_quantity = "90";
  f.advance(31000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 1);
  assert.equal(f.state.digests[0].status, "SKIPPED");
});
test("permanent SMTP rejection becomes FAILED and auth retries are bounded", async () => {
  const f = fixture({ maxAttempts: 2 });
  f.state.scopes = { "admin@example.test": ["ALL"] };
  f.addEvent();
  await f.worker.tick();
  f.state.sendHook = () => {
    throw Object.assign(new Error("bad auth"), { code: "EAUTH" });
  };
  f.advance(300000);
  await f.worker.tick();
  f.advance(31000);
  await f.worker.tick();
  assert.equal(f.state.digests[0].status, "FAILED");
  assert.equal(f.state.sent.length, 2);
});
test("durable queued items resume with a new worker after restart", async () => {
  const f = fixture();
  f.addEvent();
  await f.worker.tick();
  f.advance(300000);
  await f.newWorker().tick();
  assert.equal(f.state.sent.length, 3);
  await f.newWorker().tick();
  assert.equal(f.state.sent.length, 3);
});
test("lost SMTP acknowledgement can replay the same digest ID, with stable Message-ID", async () => {
  const f = fixture();
  f.state.scopes = { "admin@example.test": ["ALL"] };
  f.addEvent();
  await f.worker.tick();
  f.state.failAck = true;
  f.advance(300000);
  assert.equal(await f.worker.tick(), "ERROR");
  assert.equal(f.state.digests[0].status, "PROCESSING");
  assert.equal(await f.newWorker().tick(), "IDLE");
  f.state.failAck = false;
  f.advance(301000);
  await f.newWorker().tick();
  assert.equal(f.state.sent.length, 2);
  assert.equal(f.state.sent[0].messageId, f.state.sent[1].messageId);
});
test("newer low-stock episode supersedes an older queued material row", async () => {
  const f = fixture();
  const old = f.addEvent();
  await f.worker.tick();
  old.context.superseded = 1;
  f.addEvent();
  await f.worker.tick();
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 3);
  assert.ok(f.state.sent.every((m) => m.subject.includes("1 material")));
});
test("duplicate location/material pairs are deduplicated but same material at other locations is distinct", async () => {
  const f = fixture();
  f.addEvent();
  f.addEvent();
  f.addEvent({ location: "LOC-002" });
  await f.worker.tick();
  f.advance(300000);
  await f.worker.tick();
  const m = f.state.sent.find((m) => m.envelope.to[0] === "admin@example.test");
  assert.equal(m.subject, "Low stock summary: 2 materials");
});
test("malformed or inactive events fail/skip before being added to digest", async () => {
  const f = fixture();
  f.addEvent({ payload: { event: "BAD" } });
  f.addEvent({ material: "M002", context: { location_active: 0 } });
  await f.worker.tick();
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 0);
  assert.equal(f.state.events[0].status, "FAILED");
  assert.equal(f.state.events[1].status, "SKIPPED");
});
test("no-recipient preparation waits, then can succeed after adding valid addresses", async () => {
  const f = fixture();
  f.state.scopes = {};
  f.addEvent();
  await f.worker.tick();
  assert.equal(f.state.events[0].status, "PENDING");
  f.state.scopes = { "admin@example.test": ["ALL"] };
  f.advance(31000);
  await f.worker.tick();
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 1);
});
test("legacy partially accepted event preserves SENT recipient rows", async () => {
  const f = fixture();
  const e = f.addEvent({ initialized: true });
  f.state.deliveries = [
    {
      id: 1,
      outbox_id: e.id,
      recipient_email: "admin@example.test",
      status: "SENT",
      attempts: 1,
    },
    {
      id: 2,
      outbox_id: e.id,
      recipient_email: "store1@example.test",
      status: "PENDING",
      attempts: 1,
    },
  ];
  await f.worker.tick();
  f.advance(300000);
  await f.worker.tick();
  assert.equal(f.state.sent.length, 1);
  assert.equal(f.state.sent[0].envelope.to[0], "store1@example.test");
  assert.equal(f.state.deliveries[0].status, "SENT");
});
test("overlapping ticks share one run and a second worker cannot claim an active digest", async () => {
  const f = fixture();
  f.state.scopes = { "admin@example.test": ["ALL"] };
  f.addEvent();
  await f.worker.tick();
  let release;
  f.state.sendHook = (m) =>
    new Promise((resolve) => {
      release = () => resolve({ accepted: m.envelope.to });
    });
  f.advance(300000);
  const a = f.worker.tick(),
    b = f.worker.tick();
  assert.equal(a, b);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await f.newWorker().tick(), "IDLE");
  release();
  await a;
  assert.equal(f.state.sent.length, 1);
});
test("logs exclude addresses, raw SMTP responses and credentials", async () => {
  const f = fixture();
  f.addEvent();
  await f.worker.tick();
  f.state.sendHook = () => {
    throw Object.assign(new Error("password secret someone@example.test"), {
      code: "EAUTH",
    });
  };
  f.advance(300000);
  await f.worker.tick();
  assert.doesNotMatch(
    JSON.stringify(f.state.logs),
    /secret|password|@example.test/,
  );
});
test("digest HTML escapes values, does not add different units, and generates MIME offline", async () => {
  const settings = {
      fromName: "Sumithra",
      fromEmail: "sender@example.test",
      messageDomain: "example.test",
    },
    digest = {
      id: 7,
      recipient_email: "one@example.test",
      window_start: "2026-11-25T10:00:00Z",
      window_end: "2026-11-25T10:05:00Z",
    },
    rows = [
      {
        context: {
          location_code: "LOC-001",
          location_name: "<script>",
          material_code: "M001",
          material_name: "Cotton & fabric",
          current_quantity: "1.125",
          minimum_stock: "50",
          current_unit: "m",
        },
      },
      {
        context: {
          location_code: "LOC-001",
          location_name: "<script>",
          material_code: "M002",
          material_name: "Thread",
          current_quantity: "2",
          minimum_stock: "5",
          current_unit: "rolls",
        },
      },
    ];
  const m = lowStockDigestMessage({ digest, rows, settings });
  assert.doesNotMatch(m.html, /<script>/);
  assert.match(m.html, /&lt;script&gt;/);
  assert.match(m.html, /Cotton &amp; fabric/);
  assert.match(m.text, /1.125 m/);
  assert.match(m.text, /2 rolls/);
  assert.match(m.text, /15:30/);
  assert.equal(m.subject, "Low stock summary: 2 materials");
  assert.equal(m.envelope.to.length, 1);
  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
  });
  const info = await transport.sendMail(m);
  assert.match(info.message.toString(), /multipart\/alternative/);
  assert.throws(() => lowStockDigestMessage({ digest, rows: [], settings }));
});
test("stop blocks new preparation and SMTP calls", async () => {
  const f = fixture();
  f.addEvent();
  await f.worker.stop();
  assert.equal(await f.worker.tick(), "DISABLED");
  assert.equal(f.state.sent.length, 0);
});