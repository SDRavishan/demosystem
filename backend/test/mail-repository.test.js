import { test } from "node:test";
import assert from "node:assert/strict";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_mail_repository_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createMailRepository, retryFailedEmailEvent } =
  await import("../src/mail-repository.js");
const settings = { leaseSeconds: 300, maxAttempts: 6 };
const job = { id: 7, token: "saved-lease-token", attempts: 1 };
// Scripted SQL boundary checks: no live MySQL and no SMTP network calls.
function fake({
  claimRows = [],
  owned = true,
  deliveryRows = [],
  statusRows = [],
  outboxStatus = "FAILED",
  failAt = "",
} = {}) {
  const calls = [];
  const db = {
    calls,
    begins: 0,
    commits: 0,
    rollbacks: 0,
    releases: 0,
    async execute(sql, values = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      calls.push({ q, values });
      if (failAt && q.startsWith(failAt))
        throw Object.assign(new Error("DB connection failed"), {
          code: "ECONNRESET",
        });
      if (q.startsWith("SELECT o.id, o.payload_json")) return [claimRows];
      if (q.startsWith("SELECT o.id FROM stock_alert_outbox"))
        return [owned ? [{ id: job.id }] : []];
      if (
        q.startsWith(
          "SELECT id, recipient_email, status, attempts, (available_at",
        )
      )
        return [deliveryRows];
      if (q.startsWith("SELECT status FROM stock_alert_email_deliveries"))
        return [statusRows];
      if (q.startsWith("SELECT status FROM stock_alert_outbox"))
        return [[{ status: outboxStatus }]];
      return [{ affectedRows: 1 }];
    },
    async getConnection() {
      return {
        beginTransaction: async () => {
          db.begins++;
        },
        execute: db.execute.bind(db),
        commit: async () => {
          db.commits++;
        },
        rollback: async () => {
          db.rollbacks++;
        },
        release: () => {
          db.releases++;
        },
        destroy() {},
      };
    },
  };
  return db;
}
test("queue claim locks eligible parent/job rows and skips rows held by other workers", async () => {
  const db = fake({
    claimRows: [
      {
        id: 7,
        payload_json: { event: "LOW_STOCK" },
        attempts: 2,
        initialized: 1,
      },
    ],
  });
  const claimed = await createMailRepository(db, settings).claim();
  assert.equal(claimed.id, 7);
  assert.equal(claimed.attempts, 3);
  assert.equal(claimed.initialized, true);
  assert.match(claimed.token, /^[a-f0-9-]{36}$/);
  assert.match(db.calls[0].q, /FOR UPDATE SKIP LOCKED$/);
  assert.match(db.calls[0].q, /o.available_at <= UTC_TIMESTAMP/);
  assert.match(db.calls[0].q, /j.lease_expires_at <= UTC_TIMESTAMP/);
  const insert = db.calls.find((c) =>
    c.q.startsWith("INSERT INTO stock_alert_email_jobs"),
  );
  assert.deepEqual(insert.values, [7, claimed.token, 300, claimed.token, 300]);
  assert.equal(db.commits, 1);
  assert.equal(db.releases, 1);
});
test("empty queue performs no lease/claim writes", async () => {
  const db = fake();
  assert.equal(await createMailRepository(db, settings).claim(), null);
  assert.equal(db.calls.length, 1);
  assert.equal(db.commits, 1);
});
test("claim writes roll back together when outbox status update fails", async () => {
  const db = fake({
    claimRows: [{ id: 7, attempts: 0 }],
    failAt: "UPDATE stock_alert_outbox SET status",
  });
  await assert.rejects(createMailRepository(db, settings).claim(), {
    code: "ECONNRESET",
  });
  assert.equal(db.commits, 0);
  assert.equal(db.rollbacks, 1);
  assert.equal(db.releases, 1);
});
test("lost lease rejects write before changing recipient state", async () => {
  const db = fake({ owned: false });
  await assert.rejects(
    createMailRepository(db, settings).sent(job, { id: 11 }, "message"),
    { code: "LEASE_LOST" },
  );
  assert.equal(db.calls.length, 1);
  assert.equal(db.rollbacks, 1);
});
test("lease renewal is fenced by event ID, token, expiry and PROCESSING state", async () => {
  const db = fake();
  await createMailRepository(db, settings).initialize(job, [
    "one@example.test",
  ]);
  assert.deepEqual(db.calls[0].values, [7, "saved-lease-token"]);
  assert.match(db.calls[0].q, /o.status = 'PROCESSING'/);
  assert.match(db.calls[0].q, /j.lease_expires_at > UTC_TIMESTAMP/);
  assert.match(db.calls[0].q, /FOR UPDATE$/);
  assert.deepEqual(db.calls[1].values, [300, 7, "saved-lease-token"]);
});
test("recipient fanout is initialized transactionally using bound addresses", async () => {
  const db = fake();
  await createMailRepository(db, settings).initialize(job, [
    "one@example.test",
    "two@example.test",
  ]);
  const inserts = db.calls.filter((c) =>
    c.q.startsWith("INSERT IGNORE INTO stock_alert_email_deliveries"),
  );
  assert.equal(inserts.length, 2);
  assert.deepEqual(inserts[0].values, [7, "one@example.test"]);
  assert.ok(inserts.every((c) => !c.q.includes("@example.test")));
  assert.match(db.calls.at(-1).q, /SET initialized = 1/);
  assert.equal(db.commits, 1);
});
test("fanout error rolls back without marking initialization complete", async () => {
  const db = fake({
    failAt: "INSERT IGNORE INTO stock_alert_email_deliveries",
  });
  await assert.rejects(
    createMailRepository(db, settings).initialize(job, ["one@example.test"]),
    { code: "ECONNRESET" },
  );
  assert.equal(db.rollbacks, 1);
  assert.equal(db.commits, 0);
  assert.ok(!db.calls.some((c) => c.q.includes("SET initialized = 1")));
});
test("begin-delivery records attempt inside the lease transaction before SMTP", async () => {
  const db = fake({
    deliveryRows: [
      {
        id: 11,
        recipient_email: "one@example.test",
        status: "PENDING",
        attempts: 2,
        ready: 1,
      },
    ],
  });
  const active = await createMailRepository(db, settings).beginDelivery(job, {
    id: 11,
  });
  assert.equal(active.attempts, 3);
  assert.match(db.calls.at(-1).q, /attempts = attempts \+ 1/);
  assert.equal(db.commits, 1);
});
for (const row of [
  null,
  { id: 11, status: "SENT", attempts: 1, ready: 1 },
  { id: 11, status: "PENDING", attempts: 1, ready: 0 },
])
  test(
    "begin-delivery skips absent, completed or future attempts " +
      JSON.stringify(row),
    async () => {
      const db = fake({ deliveryRows: row ? [row] : [] });
      assert.equal(
        await createMailRepository(db, settings).beginDelivery(job, { id: 11 }),
        null,
      );
      assert.ok(
        !db.calls.some((c) => c.q.includes("SET attempts = attempts + 1")),
      );
    },
  );
test("crashed attempts eventually exhaust without another SMTP send", async () => {
  const db = fake({
    deliveryRows: [{ id: 11, status: "PENDING", attempts: 6, ready: 1 }],
  });
  assert.equal(
    await createMailRepository(db, settings).beginDelivery(job, { id: 11 }),
    null,
  );
  assert.match(db.calls.at(-1).q, /ATTEMPTS_EXHAUSTED/);
});
test("SMTP accepted acknowledgement is scoped and does not rewrite other recipients", async () => {
  const db = fake();
  await createMailRepository(db, settings).sent(
    job,
    { id: 11 },
    "m".repeat(400),
  );
  const c = db.calls.at(-1);
  assert.deepEqual(c.values, ["m".repeat(255), 11, 7]);
  assert.match(c.q, /status = 'SENT'/);
  assert.match(c.q, /status = 'PENDING'/);
  assert.match(c.q, /sent_at = UTC_TIMESTAMP/);
});
for (const [attempts, permanent, expected] of [
  [1, false, "PENDING"],
  [6, false, "FAILED"],
  [1, true, "FAILED"],
])
  test(`delivery failure attempts=${attempts} permanent=${permanent}`, async () => {
    const db = fake();
    await createMailRepository(db, settings).failed(
      job,
      { id: 11, attempts },
      "EAUTH",
      permanent,
    );
    assert.equal(db.calls.at(-1).values[0], expected);
    assert.equal(db.calls.at(-1).values[1], "EAUTH");
    assert.equal(db.calls.at(-1).values[2], 30 * 2 ** (attempts - 1));
  });
for (const [rows, expected] of [
  [["PENDING", "SENT"], "PENDING"],
  [["FAILED", "SENT"], "FAILED"],
  [["SKIPPED", "SENT"], "SENT"],
  [["SKIPPED"], "SKIPPED"],
  [[], "SKIPPED"],
])
  test("parent summary reflects per-recipient statuses " + rows, async () => {
    const db = fake({ statusRows: rows.map((status) => ({ status })) });
    assert.equal(
      await createMailRepository(db, settings).finish(job),
      expected,
    );
    const release = db.calls.at(-1);
    assert.match(release.q, /lease_token = NULL/);
    assert.deepEqual(release.values.slice(1), [
      expected,
      7,
      "saved-lease-token",
    ]);
    if (expected === "PENDING")
      assert.ok(db.calls.some((c) => c.q.includes("SELECT MIN(available_at)")));
  });
for (const attempts of [1, 6])
  test(
    "no recipient result remains observable and retry bounded " + attempts,
    async () => {
      const db = fake();
      assert.equal(
        await createMailRepository(db, settings).noRecipients({
          ...job,
          attempts,
        }),
        attempts === 6 ? "FAILED" : "PENDING",
      );
      assert.equal(db.calls.at(-1).values[0], "NO_RECIPIENTS");
    },
  );
test("stale event skips only pending recipients, preserving accepted audit records", async () => {
  const db = fake();
  assert.equal(
    await createMailRepository(db, settings).stopEvent(
      job,
      "SKIPPED",
      "STOCK_RECOVERED",
    ),
    "SKIPPED",
  );
  const update = db.calls.find((c) =>
    c.q.startsWith("UPDATE stock_alert_email_deliveries"),
  );
  assert.match(update.q, /WHERE outbox_id = \? AND status = 'PENDING'/);
  assert.deepEqual(update.values, ["STOCK_RECOVERED", 7]);
});
test("manual retry resets FAILED recipients and leaves SENT/SKIPPED rows unchanged", async () => {
  const db = fake();
  await retryFailedEmailEvent(db, 7);
  const updates = db.calls.filter((c) => c.q.startsWith("UPDATE"));
  assert.equal(updates.length, 3);
  assert.match(updates[0].q, /WHERE outbox_id = \? AND status = 'FAILED'/);
  assert.equal(db.commits, 1);
});
for (const status of ["SENT", "PENDING", "PROCESSING", "SKIPPED"])
  test("manual retry refuses " + status + " events", async () => {
    const db = fake({ outboxStatus: status });
    await assert.rejects(retryFailedEmailEvent(db, 7));
    assert.equal(db.rollbacks, 1);
    assert.equal(db.commits, 0);
    assert.equal(db.calls.length, 1);
  });
for (const id of [0, -1, 4294967296, 1.5, "7"])
  test("manual retry validates event ID " + id, async () => {
    const db = fake();
    await assert.rejects(retryFailedEmailEvent(db, id));
    assert.equal(db.calls.length, 0);
    assert.equal(db.begins, 0);
  });