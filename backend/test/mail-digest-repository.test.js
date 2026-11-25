import { test } from "node:test";
import assert from "node:assert/strict";
import { retrySeconds } from "../src/mailer.js";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_digest_repository_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createDigestRepository, retryFailedDigest } =
  await import("../src/mail-digest-repository.js");
const settings = { digestSeconds: 300, leaseSeconds: 300, maxAttempts: 6 };
const digest = { id: "7", token: "owned-token", attempts: 1 };
const initialMembers = [
  {
    id: "11",
    outbox_id: 1,
    recipient_email: "one@example.test",
    status: "PENDING",
  },
  {
    id: "12",
    outbox_id: 2,
    recipient_email: "one@example.test",
    status: "PENDING",
  },
];
function fake({
  owned = true,
  claimRows = [],
  members = initialMembers,
  unmapped = [{ id: "11", recipient_email: "one@example.test" }],
  eventStatuses = ["PENDING"],
  digestStatus = "FAILED",
  failAt = "",
  openDigest = { id: "7", status: "PENDING", attempts: 0 },
} = {}) {
  const db = {
    calls: [],
    commits: 0,
    rollbacks: 0,
    begins: 0,
    releases: 0,
    async execute(sql, values = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      db.calls.push({ q, values });
      if (failAt && q.startsWith(failAt))
        throw Object.assign(new Error("injected DB failure"), {
          code: "ECONNRESET",
        });
      if (q.startsWith("SELECT id FROM stock_alert_digest_control"))
        return [[{ id: 1 }]];
      if (q.startsWith("SELECT id FROM stock_alert_email_digests WHERE id"))
        return [owned ? [{ id: 7 }] : []];
      if (q.startsWith("SELECT o.id FROM stock_alert_outbox"))
        return [owned ? [{ id: 1 }] : []];
      if (q.startsWith("SELECT *, CAST")) return [claimRows];
      if (q.startsWith("SELECT UTC_TIMESTAMP"))
        return [[{ now_utc: new Date("2026-11-25T10:02:00Z") }]];
      if (q.startsWith("SELECT CAST(d.id AS CHAR) AS id, d.recipient_email"))
        return [unmapped];
      if (q.startsWith("SELECT CAST(id AS CHAR)")) return [[openDigest]];
      if (
        q.startsWith(
          "SELECT CAST(d.id AS CHAR) AS id, d.outbox_id, d.recipient_email",
        )
      )
        return [members];
      if (q.startsWith("SELECT CAST(d.id AS CHAR) AS id, d.outbox_id FROM"))
        return [members];
      if (q.startsWith("SELECT status FROM stock_alert_email_digests"))
        return [[{ status: digestStatus }]];
      if (q.startsWith("SELECT status FROM stock_alert_email_deliveries"))
        return [eventStatuses.map((status) => ({ status }))];
      return [{ affectedRows: 1 }];
    },
    async getConnection() {
      return {
        beginTransaction: async () => db.begins++,
        execute: db.execute.bind(db),
        commit: async () => db.commits++,
        rollback: async () => db.rollbacks++,
        release: () => db.releases++,
        destroy() {},
      };
    },
  };
  return db;
}
test("digest claim coordinates before row lock and only selects due/expired work", async () => {
  const db = fake({
    claimRows: [
      {
        id: 7,
        digest_id_text: "7",
        recipient_email: "one@example.test",
        attempts: 0,
      },
    ],
  });
  const d = await createDigestRepository(db, settings).claim();
  assert.equal(d.id, "7");
  assert.equal(d.attempts, 1);
  assert.match(d.token, /^[a-f0-9-]{36}$/);
  assert.match(db.calls[0].q, /control WHERE id = 1 FOR UPDATE/);
  assert.match(db.calls[1].q, /available_at <= UTC_TIMESTAMP/);
  assert.match(db.calls[1].q, /lease_expires_at <= UTC_TIMESTAMP/);
  assert.match(db.calls[1].q, /FOR UPDATE SKIP LOCKED/);
  assert.equal(db.commits, 1);
});
test("empty digest queue has no update", async () => {
  const db = fake();
  assert.equal(await createDigestRepository(db, settings).claim(), null);
  assert.equal(db.calls.length, 2);
});
test("digest lease loss rejects updates before recipient writes", async () => {
  const db = fake({ owned: false });
  await assert.rejects(
    createDigestRepository(db, settings).accepted(digest, ["11"], "m"),
    { code: "LEASE_LOST" },
  );
  assert.equal(db.rollbacks, 1);
  assert.ok(
    !db.calls.some((c) =>
      c.q.startsWith("UPDATE stock_alert_email_deliveries"),
    ),
  );
});
test("event fanout and digest membership are saved in the same transaction", async () => {
  const db = fake();
  await createDigestRepository(db, settings).queueEvent(
    { id: 1, token: "event-token", initialized: false },
    ["one@example.test"],
  );
  assert.equal(db.commits, 1);
  assert.match(db.calls[0].q, /digest_control/);
  assert.match(db.calls[1].q, /lease_expires_at > UTC_TIMESTAMP/);
  const fan = db.calls.find((c) =>
    c.q.startsWith("INSERT IGNORE INTO stock_alert_email_deliveries"),
  );
  assert.deepEqual(fan.values, [1, "one@example.test"]);
  assert.ok(!fan.q.includes("one@example.test"));
  const create = db.calls.find((c) =>
    c.q.startsWith("INSERT IGNORE INTO stock_alert_email_digests"),
  );
  assert.equal(create.values[1].toISOString(), "2026-11-25T10:00:00.000Z");
  assert.equal(create.values[2].toISOString(), "2026-11-25T10:05:00.000Z");
  assert.equal(create.values[3].toISOString(), "2026-11-25T10:05:00.000Z");
  assert.match(
    db.calls.find((c) =>
      c.q.startsWith("SELECT CAST(d.id AS CHAR) AS id, d.recipient_email"),
    ).q,
    /d.status = 'PENDING' AND i.delivery_id IS NULL/,
  );
  assert.ok(
    db.calls.some((c) =>
      c.q.startsWith("INSERT INTO stock_alert_email_digest_items"),
    ),
  );
  assert.ok(
    db.calls.some(
      (c) =>
        c.q.startsWith("UPDATE stock_alert_outbox") && c.values[0] === "QUEUED",
    ),
  );
});
test("legacy initialized events reuse pending rows without reinserting old recipient snapshots", async () => {
  const db = fake();
  await createDigestRepository(db, settings).queueEvent(
    { id: 1, token: "e", initialized: true },
    [],
  );
  assert.ok(
    !db.calls.some((c) =>
      c.q.startsWith("INSERT IGNORE INTO stock_alert_email_deliveries"),
    ),
  );
  assert.ok(
    db.calls.some((c) =>
      c.q.startsWith("INSERT INTO stock_alert_email_digest_items"),
    ),
  );
});
test("late mapping cannot alter frozen or accepted digest membership", async () => {
  const db = fake({ openDigest: { id: "7", status: "SENT", attempts: 1 } });
  await assert.rejects(
    createDigestRepository(db, settings).queueEvent(
      { id: 1, token: "e", initialized: true },
      [],
    ),
  );
  assert.equal(db.rollbacks, 1);
  assert.equal(db.commits, 0);
  assert.ok(
    !db.calls.some((c) =>
      c.q.startsWith("INSERT INTO stock_alert_email_digest_items"),
    ),
  );
});
test("mapping failure rolls back fanout, membership and initialized flag together", async () => {
  const db = fake({ failAt: "INSERT INTO stock_alert_email_digest_items" });
  await assert.rejects(
    createDigestRepository(db, settings).queueEvent(
      { id: 1, token: "e", initialized: false },
      ["one@example.test"],
    ),
    { code: "ECONNRESET" },
  );
  assert.equal(db.rollbacks, 1);
  assert.equal(db.commits, 0);
  assert.ok(
    !db.calls.some((c) =>
      c.q.startsWith("UPDATE stock_alert_outbox SET status"),
    ),
  );
});
test("classification must cover every pending item exactly once", async () => {
  for (const [ids, skipped] of [
    [["11"], new Map()],
    [["11", "11"], new Map([["12", "SKIP"]])],
    [["11", "12"], new Map([["11", "SKIP"]])],
    [["99"], new Map([["12", "SKIP"]])],
  ]) {
    const db = fake();
    await assert.rejects(
      createDigestRepository(db, settings).prepareAttempt(digest, ids, skipped),
      { code: "LEASE_LOST" },
    );
    assert.equal(db.rollbacks, 1);
  }
});
test("preparing a digest updates selected attempts and marks recovered items skipped", async () => {
  const db = fake();
  assert.equal(
    await createDigestRepository(db, settings).prepareAttempt(
      digest,
      ["11"],
      new Map([["12", "STOCK_RECOVERED"]]),
    ),
    true,
  );
  const skip = db.calls.find((c) => c.q.includes("SET status = 'SKIPPED'"));
  assert.deepEqual(skip.values, ["STOCK_RECOVERED", "12"]);
  const attempted = db.calls.find((c) =>
    c.q.includes("SET attempts = attempts + 1"),
  );
  assert.deepEqual(attempted.values, ["11"]);
  assert.ok(db.calls.every((c) => !c.q.includes("STOCK_RECOVERED")));
});
test("empty filtered digest becomes skipped without an attempt increment", async () => {
  const db = fake({ eventStatuses: ["SKIPPED"] });
  assert.equal(
    await createDigestRepository(db, settings).prepareAttempt(
      digest,
      [],
      new Map([
        ["11", "STOCK_RECOVERED"],
        ["12", "STOCK_RECOVERED"],
      ]),
    ),
    false,
  );
  assert.ok(!db.calls.some((c) => c.q.includes("SET attempts = attempts + 1")));
  const release = db.calls.find((c) =>
    c.q.startsWith("UPDATE stock_alert_email_digests SET status"),
  );
  assert.equal(release.values[0], "SKIPPED");
});
test("accepted digest updates included material rows atomically and stores one SMTP message ID", async () => {
  const db = fake({ eventStatuses: ["SENT"] });
  assert.equal(
    await createDigestRepository(db, settings).accepted(
      digest,
      ["11", "12"],
      "same-message",
    ),
    "SENT",
  );
  const sent = db.calls.find((c) => c.q.includes("SET status = 'SENT'"));
  assert.deepEqual(sent.values, ["same-message", "11", "12"]);
  assert.match(sent.q, /status = 'PENDING'/);
  const release = db.calls.find((c) =>
    c.q.startsWith("UPDATE stock_alert_email_digests SET status"),
  );
  assert.equal(release.values[0], "SENT");
  assert.equal(release.values[2], "same-message");
  assert.equal(db.commits, 1);
});
test("cross-digest delivery IDs are refused on both acceptance and failure", async () => {
  for (const kind of ["accepted", "failed"]) {
    const db = fake();
    await assert.rejects(
      createDigestRepository(db, settings)[kind](digest, ["99"], "test"),
      { code: "LEASE_LOST" },
    );
    assert.equal(db.rollbacks, 1);
  }
});
test("failed accepted-ack transaction rolls back, retaining retry reconciliation path", async () => {
  const db = fake({ failAt: "UPDATE stock_alert_email_digests SET status" });
  await assert.rejects(
    createDigestRepository(db, settings).accepted(digest, ["11", "12"], "m"),
    { code: "ECONNRESET" },
  );
  assert.equal(db.rollbacks, 1);
  assert.equal(db.commits, 0);
});
for (const [attempts, permanent, expected] of [
  [1, false, "PENDING"],
  [6, false, "FAILED"],
  [1, true, "FAILED"],
])
  test(`digest failure attempts=${attempts} permanent=${permanent}`, async () => {
    const db = fake();
    assert.equal(
      await createDigestRepository(db, settings).failed(
        { ...digest, attempts },
        ["11", "12"],
        "EAUTH",
        permanent,
      ),
      expected,
    );
    const c = db.calls.find((c) =>
      c.q.startsWith("UPDATE stock_alert_email_digests SET status"),
    );
    assert.equal(c.values[0], expected);
    assert.equal(
      c.values[4],
      expected === "PENDING" ? retrySeconds(attempts) : 0,
    );
  });
for (const [statuses, expected] of [
  [["PENDING", "SENT"], "QUEUED"],
  [["FAILED", "SENT"], "FAILED"],
  [["SENT", "SKIPPED"], "SENT"],
  [["SKIPPED"], "SKIPPED"],
])
  test(
    "per-event status uses latest locked recipient states " + statuses,
    async () => {
      const db = fake({ eventStatuses: statuses });
      await createDigestRepository(db, settings).accepted(digest, ["11"], "m");
      const reads = db.calls.filter((c) =>
        c.q.startsWith("SELECT status FROM stock_alert_email_deliveries"),
      );
      assert.ok(reads.every((c) => c.q.endsWith("FOR UPDATE")));
      assert.ok(
        db.calls
          .filter((c) => c.q.startsWith("UPDATE stock_alert_outbox"))
          .every((c) => c.values[0] === expected),
      );
    },
  );
test("manual digest retry preserves SENT and SKIPPED audit rows", async () => {
  const db = fake();
  await retryFailedDigest(db, "7");
  const updates = db.calls.filter((c) =>
    c.q.startsWith("UPDATE stock_alert_email_deliveries"),
  );
  assert.ok(updates.every((c) => c.q.endsWith("AND status = 'FAILED'")));
  assert.ok(
    db.calls.some(
      (c) =>
        c.q.includes("attempts = 0") &&
        c.q.includes("stock_alert_email_digests"),
    ),
  );
  assert.equal(db.commits, 1);
});
for (const status of ["SENT", "SKIPPED", "PENDING", "PROCESSING"])
  test("manual retry refuses " + status, async () => {
    const db = fake({ digestStatus: status });
    await assert.rejects(retryFailedDigest(db, "7"));
    assert.equal(db.rollbacks, 1);
    assert.equal(db.commits, 0);
  });
for (const id of ["0", "-1", "1.2", "abc", "18446744073709551616"])
  test("manual retry validates numeric ID " + id, async () => {
    const db = fake();
    await assert.rejects(retryFailedDigest(db, id));
    assert.equal(db.begins, 0);
  });

test("legacy event retry cannot reset an event already assigned to a digest", async () => {
  const { retryFailedEmailEvent } = await import("../src/mail-repository.js");
  const db = fake();
  const original = db.execute.bind(db);
  db.execute = async (sql, values = []) => {
    const query = sql.replace(/\s+/g, " ").trim();
    if (query.startsWith("SELECT status FROM stock_alert_outbox"))
      return [[{ status: "FAILED" }]];
    if (query.startsWith("SELECT i.digest_id")) return [[{ digest_id: 7 }]];
    return original(sql, values);
  };
  await assert.rejects(retryFailedEmailEvent(db, 1), {
    code: "DIGEST_RETRY_REQUIRED",
  });
  assert.equal(db.rollbacks, 1);
  assert.equal(db.commits, 0);
  assert.ok(!db.calls.some((call) => call.q.startsWith("UPDATE")));
});