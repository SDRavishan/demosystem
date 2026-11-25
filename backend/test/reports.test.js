import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_reports_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { pool } = await import("../src/db.js");
const {
  createReport,
  loadReport,
  reportPage,
  reportLocations,
  reportQuery,
  filterSchema,
  formatReportRows,
} = await import("../src/report-data.js");
const { reportRoutes } = await import("../src/report-routes.js");
const { ApiError, errorHandler } = await import("../src/errors.js");
const { summaryFor, displayValue, colomboDay } =
  await import("../src/report-definitions.js");
after(() => pool.end());
const admin = { id: "a", role: "ADMIN", assignedLocation: null },
  store = { id: "s", role: "STORE_MANAGER", assignedLocation: "LOC-001" };
const types = ["STOCK", "TRANSACTIONS", "REQUESTS", "ADJUSTMENTS", "TRANSFERS"];
const sample = (i = 1) => ({
  id: i,
  location_code: "LOC-001",
  location_name: "Polgahawela",
  material_code: `M${String(i).padStart(3, "0")}`,
  material_name: "Cotton Fabric",
  unit: "m",
  quantity: "10.125",
  minimum_stock: "20.000",
  report_day: "2026-11-25",
  required_day: "2026-11-26",
  type: "STOCK_IN",
  previous_quantity: "100.125",
  new_quantity: "80.000",
  system_quantity: "100.125",
  physical_quantity: "80.000",
  requested_by_name: "Store User",
  sent_by_name: "Store User",
  status: "PENDING",
  reason: "Physical count",
  from_location_code: "LOC-001",
  from_location_name: "Polgahawela",
  to_location_code: "LOC-002",
  to_location_name: "Weeraketiya",
  notes: "Movement note",
});
// Deliberate SQL test double. Shape/value assertions below complement this model;
// this does not prove MySQL isolation or migration compatibility.
class Database {
  constructor() {
    this.actor = {
      id: "a",
      role: "ADMIN",
      assigned_location: null,
      is_active: 1,
      full_name: "Admin",
    };
    this.locations = [
      { code: "LOC-001", name: "Polgahawela", is_active: 1 },
      { code: "LOC-002", name: "Weeraketiya", is_active: 0 },
    ];
    this.data = [sample()];
    this.snapshots = [];
    this.calls = [];
    this.fail = "";
  }
  as(user) {
    this.actor = {
      id: user.id,
      role: user.role,
      assigned_location: user.assignedLocation,
      is_active: 1,
      full_name: "Report User",
    };
    return this;
  }
  async getConnection() {
    let prior;
    return {
      beginTransaction: async () => {
        prior = structuredClone(this.snapshots);
      },
      execute: this.execute.bind(this),
      commit: async () => {},
      rollback: async () => {
        this.snapshots = prior;
      },
      release() {},
      destroy() {},
    };
  }
  async execute(sql, v = []) {
    const q = sql.replace(/\s+/g, " ").trim();
    this.calls.push({ q, v });
    if (this.fail && q.startsWith(this.fail))
      throw Object.assign(new Error("SECRET database failure"), {
        code: "ECONNREFUSED",
      });
    if (q.startsWith("SELECT id, full_name"))
      return [[this.actor].filter((a) => a.id === v[0])];
    if (q.startsWith("SELECT code, name, is_active FROM locations"))
      return [this.locations.filter((l) => l.code === v[0])];
    if (q.startsWith("SELECT l.code, l.name"))
      return [
        this.actor.is_active
          ? this.locations.filter(
              (l) =>
                this.actor.role === "ADMIN" ||
                (this.actor.role === "STORE_MANAGER" &&
                  l.code === this.actor.assigned_location &&
                  l.is_active),
            )
          : [],
      ];
    if (q.startsWith("SELECT p.report_json")) {
      const p = this.snapshots.find(
        (p) =>
          p.id === v[0] &&
          p.user === v[1] &&
          p.user === this.actor.id &&
          p.role === this.actor.role &&
          this.actor.is_active &&
          (p.role === "ADMIN"
            ? p.location === null
            : p.location === this.actor.assigned_location &&
              this.locations.some((l) => l.code === p.location && l.is_active)),
      );
      return [
        p ? [{ report_json: p.json, expired: p.expires <= new Date() }] : [],
      ];
    }
    if (q.startsWith("SELECT id FROM report_snapshots"))
      return [
        this.snapshots
          .filter((p) => p.user === v[0])
          .sort((a, b) => b.created - a.created || b.id.localeCompare(a.id))
          .map((p) => ({ id: p.id })),
      ];
    if (q.startsWith("DELETE FROM report_snapshots WHERE user_id")) {
      this.snapshots = this.snapshots.filter(
        (p) => p.user !== v[0] || p.expires > new Date(),
      );
      return [{ affectedRows: 0 }];
    }
    if (q.startsWith("DELETE FROM report_snapshots WHERE id")) {
      this.snapshots = this.snapshots.filter(
        (p) => p.id !== v[0] || p.user !== v[1],
      );
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("INSERT INTO report_snapshots")) {
      this.snapshots.push({
        id: v[0],
        user: v[1],
        role: v[2],
        location: v[3],
        json: v[6],
        created: v[8],
        expires: v[9],
      });
      return [{ affectedRows: 1 }];
    }
    if (
      q.startsWith("SELECT ") &&
      /FROM (warehouse_stock|stock_transactions|material_requests|stock_adjustment_requests|stock_transfers)/.test(
        q,
      )
    )
      return [structuredClone(this.data)];
    throw new Error(`Unhandled report SQL: ${q}`);
  }
}
for (const type of types) {
  test(`${type}: generation persists fixed owner-scoped snapshot and full summary`, async () => {
    const db = new Database(),
      report = await createReport(db, admin, { report: type });
    assert.equal(report.total, 1);
    assert.equal(report.type, type);
    assert.equal(report.summary[0][1], 1);
    assert.equal(
      new Date(report.expiresAt) - new Date(report.generatedAt),
      900000,
    );
    db.data[0].material_name = "CHANGED LIVE";
    const loaded = await loadReport(db, admin, report.id);
    assert.equal(loaded.rows[0].materialName, "Cotton Fabric");
    assert.equal(loaded.generatedAt, report.generatedAt);
    assert.equal(db.snapshots.length, 1);
    assert.equal(reportPage(report).rows.length, 1);
    assert.ok(!JSON.stringify(report).includes("password"));
  });
}
for (const type of types) {
  test(`${type}: Store ALL normalizes to current location and parameterized own scope`, async () => {
    const db = new Database().as(store);
    const report = await createReport(db, store, { report: type });
    assert.equal(report.filters.location, "LOC-001");
    const query = db.calls.find((c) =>
      /FROM (warehouse_stock|stock_transactions|material_requests|stock_adjustment_requests|stock_transfers)/.test(
        c.q,
      ),
    );
    if (type === "TRANSFERS") {
      assert.match(
        query.q,
        /\(r.from_location_code = \? OR r.to_location_code = \?\)/,
      );
      assert.deepEqual(query.v, ["LOC-001", "LOC-001"]);
    } else if (type === "ADJUSTMENTS") {
      assert.match(query.q, /r.requested_by = \? AND r.location_code = \?/);
      assert.deepEqual(query.v, ["s", "LOC-001"]);
    } else assert.deepEqual(query.v, ["LOC-001"]);
    assert.equal(db.snapshots[0].location, "LOC-001");
  });
}
for (const type of types)
  test(`${type}: Store cannot select other location`, async () => {
    const db = new Database().as(store);
    await assert.rejects(
      createReport(db, store, { report: type, location: "LOC-002" }),
      (e) => e.status === 403,
    );
    assert.equal(db.snapshots.length, 0);
  });
for (const body of [
  { report: "FAKE" },
  { report: "STOCK", fromDate: "2026-11-01" },
  { report: "STOCK", status: "APPROVED" },
  { report: "REQUESTS", status: "LOW" },
  { report: "TRANSACTIONS", status: "PENDING" },
  { report: "ADJUSTMENTS", transactionType: "STOCK_IN" },
  { report: "REQUESTS", direction: "OUTGOING" },
  { report: "REQUESTS", fromDate: "2026-02-30" },
  { report: "REQUESTS", fromDate: "2026-11-26", toDate: "2026-11-25" },
  { report: "STOCK", role: "ADMIN" },
  { report: "STOCK", search: "x".repeat(121) },
  { report: "STOCK", location: "LOC-001' OR 1=1 --" },
])
  test(`reject malformed/incompatible filters ${JSON.stringify(body)}`, () =>
    assert.equal(filterSchema.safeParse(body).success, false));
for (const [type, status, fragment] of [
  ["STOCK", "NORMAL", "s.quantity > m.minimum_stock"],
  ["STOCK", "WARNING", "s.quantity = m.minimum_stock"],
  ["STOCK", "LOW", "s.quantity < m.minimum_stock"],
  ["REQUESTS", "APPROVED", "r.status = ?"],
  ["ADJUSTMENTS", "REJECTED", "r.status = ?"],
  ["TRANSFERS", "ISSUE_REPORTED", "r.status = ?"],
])
  test(`${type} ${status} filter`, () => {
    const f = filterSchema.parse({ report: type, status }),
      q = reportQuery(f, admin);
    assert.ok(q.sql.includes(fragment));
    if (type !== "STOCK") assert.equal(q.values.at(-1), status);
  });
for (const type of types)
  test(`${type}: SQL-injection search remains bound literal`, () => {
    const search = "%' OR 1=1; DROP TABLE users; --_",
      f = filterSchema.parse({ report: type, search }),
      q = reportQuery(f, admin);
    assert.ok(!q.sql.includes(search));
    assert.match(q.sql, /LOCATE\(\?, LOWER\(/);
    assert.deepEqual(q.values, [search.toLowerCase(), search.toLowerCase()]);
    assert.match(q.sql, /LIMIT 2001$/);
  });
for (const type of types.filter((t) => t !== "STOCK"))
  test(`${type}: inclusive business dates stay bound DATE values`, () => {
    const f = filterSchema.parse({
        report: type,
        fromDate: "2026-01-01",
        toDate: "2026-11-25",
      }),
      q = reportQuery(f, admin);
    assert.match(q.sql, />= \? AND .* <= \?/);
    assert.deepEqual(q.values, ["2026-01-01", "2026-11-25"]);
  });
test("transaction type + date + literal search order", () => {
  const q = reportQuery(
    filterSchema.parse({
      report: "TRANSACTIONS",
      transactionType: "TRANSFER_IN",
      search: "M001",
      location: "LOC-001",
      fromDate: "2026-11-01",
    }),
    admin,
  );
  assert.deepEqual(q.values, [
    "LOC-001",
    "m001",
    "m001",
    "2026-11-01",
    "TRANSFER_IN",
  ]);
  assert.match(q.sql, /t.type = \?/);
});
for (const direction of ["INCOMING", "OUTGOING"])
  test(`transfer ${direction} filter`, async () => {
    const db = new Database().as(store),
      report = await createReport(db, store, {
        report: "TRANSFERS",
        direction,
      });
    assert.equal(report.filters.direction, direction);
    const q = db.calls.find((c) => c.q.includes("FROM stock_transfers"));
    assert.match(
      q.q,
      direction === "INCOMING"
        ? /AND r.to_location_code = \?/
        : /AND r.from_location_code = \?/,
    );
    assert.deepEqual(q.v, ["LOC-001", "LOC-001", "LOC-001"]);
  });
test("Admin transfer direction needs explicit location", async () =>
  assert.rejects(
    createReport(new Database(), admin, {
      report: "TRANSFERS",
      direction: "INCOMING",
    }),
    (e) => e.status === 400,
  ));
test("Admin includes inactive locations, Store only active own", async () => {
  assert.equal((await reportLocations(new Database(), admin)).length, 2);
  assert.deepEqual(
    (await reportLocations(new Database().as(store), store)).map((l) => l.code),
    ["LOC-001"],
  );
  const db = new Database();
  assert.equal(
    (await createReport(db, admin, { report: "STOCK", location: "LOC-002" }))
      .filters.location,
    "LOC-002",
  );
});
for (const change of [
  "role",
  "assignment",
  "inactive",
  "missing-location",
  "inactive-location",
])
  test(`creation denies changed actor: ${change}`, async () => {
    const db = new Database().as(store);
    if (change === "role") db.actor.role = "ADMIN";
    if (change === "assignment") db.actor.assigned_location = "LOC-002";
    if (change === "inactive") db.actor.is_active = 0;
    if (change === "missing-location") db.locations = [];
    if (change === "inactive-location") db.locations[0].is_active = 0;
    await assert.rejects(
      createReport(db, store, { report: "STOCK" }),
      (e) => e.status === 403,
    );
    assert.equal(db.snapshots.length, 0);
  });
test("Production cannot create directly either", async () => {
  const user = {
    id: "p",
    role: "PRODUCTION_MANAGER",
    assignedLocation: "LOC-001",
  };
  await assert.rejects(
    createReport(new Database().as(user), user, { report: "STOCK" }),
    (e) => e.status === 403,
  );
});
for (const mode of [
  "other-owner",
  "role",
  "location",
  "disabled",
  "inactive-location",
  "expired",
  "bad-json",
  "wrong-json-id",
])
  test(`snapshot read refuses ${mode}`, async () => {
    const db = new Database().as(store),
      r = await createReport(db, store, { report: "STOCK" });
    let actor = store;
    if (mode === "other-owner") actor = { ...store, id: "someone-else" };
    if (mode === "role") db.actor.role = "ADMIN";
    if (mode === "location") db.actor.assigned_location = "LOC-002";
    if (mode === "disabled") db.actor.is_active = 0;
    if (mode === "inactive-location") db.locations[0].is_active = 0;
    if (mode === "expired") db.snapshots[0].expires = new Date(0);
    if (mode === "bad-json") db.snapshots[0].json = "{";
    if (mode === "wrong-json-id")
      db.snapshots[0].json = JSON.stringify({ ...r, id: randomUUID() });
    await assert.rejects(
      loadReport(db, actor, r.id),
      (e) =>
        e.status ===
        (mode === "expired" ? 410 : mode.includes("json") ? 500 : 404),
    );
  });
test("invalid snapshot ID validation", async () =>
  assert.rejects(
    loadReport(new Database(), admin, "' OR 1=1"),
    (e) => e.status === 400,
  ));
test("pagination is stable and summary covers all pages", async () => {
  const db = new Database();
  db.data = Array.from({ length: 121 }, (_, i) => sample(i + 1));
  const r = await createReport(db, admin, { report: "STOCK" });
  assert.equal(reportPage(r).rows.length, 50);
  assert.equal(reportPage(r).totalPages, 3);
  assert.equal(reportPage(r, 3).rows.length, 21);
  assert.equal(reportPage(r, 3).rows[0].materialCode, "M101");
  assert.equal(reportPage(r, 2).summary[0][1], 121);
  assert.throws(
    () => reportPage(r, 4),
    (e) => e.code === "REPORT_PAGE_OUT_OF_RANGE",
  );
});
test("empty snapshot is valid one-page PDF input", async () => {
  const db = new Database();
  db.data = [];
  const r = await createReport(db, admin, { report: "STOCK" });
  assert.equal(reportPage(r).totalPages, 1);
  assert.deepEqual(r.rows, []);
  assert.ok(r.summary.every(([, n]) => n === 0));
});
test("2001 rows rejected without truncation or cache write", async () => {
  const db = new Database();
  db.data = Array.from({ length: 2001 }, () => sample());
  await assert.rejects(
    createReport(db, admin, { report: "STOCK" }),
    (e) => e.status === 413,
  );
  assert.equal(db.snapshots.length, 0);
});
test("8 MiB cache text limit", async () => {
  const db = new Database();
  db.data = [{ ...sample(), reason: "x".repeat(9 * 1024 * 1024) }];
  await assert.rejects(
    createReport(db, admin, { report: "REQUESTS" }),
    (e) => e.status === 413,
  );
});
test("cache capped at five and expired entries removed", async () => {
  const db = new Database();
  for (let i = 0; i < 6; i++)
    await createReport(db, admin, { report: "STOCK" });
  assert.equal(db.snapshots.length, 5);
  db.snapshots.forEach((p) => (p.expires = new Date(0)));
  await createReport(db, admin, { report: "STOCK" });
  assert.equal(db.snapshots.length, 1);
});
test("failure inserting cache rolls pruning back; business tables never mutated", async () => {
  const db = new Database();
  await createReport(db, admin, { report: "STOCK" });
  db.snapshots[0].expires = new Date(0);
  db.fail = "INSERT INTO report_snapshots";
  await assert.rejects(createReport(db, admin, { report: "STOCK" }));
  assert.equal(db.snapshots.length, 1);
  assert.ok(
    db.calls
      .filter((c) => /^(INSERT|UPDATE|DELETE)/.test(c.q))
      .every((c) => c.q.includes("report_snapshots")),
  );
});
test("threshold equality and three decimals", () => {
  const rows = formatReportRows("STOCK", [
    sample(),
    { ...sample(), quantity: "20.000" },
    { ...sample(), quantity: "20.001" },
  ]);
  assert.deepEqual(
    rows.map((r) => r.status),
    ["LOW", "WARNING", "NORMAL"],
  );
  assert.deepEqual(
    summaryFor("STOCK", rows).map(([, n]) => n),
    [3, 1, 1, 1],
  );
  assert.equal(displayValue(-20.125), "-20.125");
});
test("signed adjustment movement and historic names survive", () => {
  const [r] = formatReportRows("TRANSACTIONS", [
    { ...sample(), type: "ADJUSTMENT" },
  ]);
  assert.equal(r.quantity, -20.125);
  assert.equal(r.materialName, "Cotton Fabric");
  assert.equal(r.id, "TXN-000001");
  const [a] = formatReportRows("ADJUSTMENTS", [sample()]);
  assert.equal(a.difference, -20.125);
});
test("review/receipt date crosses UTC midnight in Sri Lanka", () => {
  assert.equal(colomboDay("2026-11-25T19:00:00Z"), "2026-11-26");
  const [r] = formatReportRows("TRANSFERS", [
    { ...sample(), received_at: "2026-11-25T19:00:00Z" },
  ]);
  assert.equal(r.receivedDateText, "26/11/2026");
});

// Isolated HTTP router harness: production auth/CSRF implementation is covered
// by the existing auth suite; headers here only select test fixtures.
async function serverRun(fn) {
  const db = new Database(),
    app = express();
  app.use(express.json());
  const security = {
    requireAuth(req, res, next) {
      const which = req.get("X-Test-Actor");
      if (!which) return next(new ApiError(401, "UNAUTHENTICATED", "Sign in."));
      req.user =
        which === "store"
          ? store
          : which === "production"
            ? { id: "p", role: "PRODUCTION_MANAGER" }
            : admin;
      next();
    },
    requireRole(...roles) {
      return (req, res, next) =>
        roles.includes(req.user.role)
          ? next()
          : next(new ApiError(403, "FORBIDDEN", "Access denied."));
    },
    requireCsrf(req, res, next) {
      next(
        req.get("X-CSRF-Token") === "test"
          ? undefined
          : new ApiError(403, "CSRF_INVALID", "Invalid token."),
      );
    },
  };
  app.use("/api/reports", reportRoutes(db, security));
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/reports`;
  async function call(path = "", options = {}) {
    return fetch(base + path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        "X-Test-Actor": "admin",
        "X-CSRF-Token": "test",
        ...options.headers,
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
  }
  try {
    await fn({ db, call });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
test("HTTP generation/page/PDF uses fixed snapshot and safe download headers", () =>
  serverRun(async ({ db, call }) => {
    let res = await call("", { method: "POST", body: { report: "STOCK" } });
    assert.equal(res.status, 201);
    const { report: r } = await res.json();
    db.data = [];
    res = await call(`/${r.id}?page=1`);
    assert.equal((await res.json()).report.total, 1);
    res = await call(`/${r.id}/pdf`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /application\/pdf/);
    assert.match(
      res.headers.get("content-disposition"),
      /attachment; filename="?sumithra-stock-[\d]+-[a-z\d]+\.pdf"?/,
    );
    assert.ok(
      Buffer.from(await res.arrayBuffer())
        .subarray(0, 5)
        .equals(Buffer.from("%PDF-")),
    );
    assert.equal(
      db.calls.filter((c) => c.q.startsWith("SELECT p.report_json")).length,
      3,
    );
  }));
for (const path of [
  "/options",
  "/00000000-0000-4000-8000-000000000001",
  "/00000000-0000-4000-8000-000000000001/pdf",
  "",
])
  test(`HTTP unauthenticated + Production denied ${path || "POST"}`, () =>
    serverRun(async ({ call }) => {
      const method = path ? "GET" : "POST",
        body = path ? undefined : { report: "STOCK" };
      assert.equal(
        (await call(path, { method, body, headers: { "X-Test-Actor": "" } }))
          .status,
        401,
      );
      assert.equal(
        (
          await call(path, {
            method,
            body,
            headers: { "X-Test-Actor": "production" },
          })
        ).status,
        403,
      );
    }));
test("HTTP CSRF missing denied and strict query params rejected", () =>
  serverRun(async ({ call }) => {
    assert.equal(
      (
        await call("", {
          method: "POST",
          body: { report: "STOCK" },
          headers: { "X-CSRF-Token": "" },
        })
      ).status,
      403,
    );
    assert.equal((await call("/options?role=ADMIN")).status, 400);
    assert.equal(
      (
        await call("", {
          method: "POST",
          body: { report: "STOCK" },
          headers: { "X-Test-Actor": "store" },
        })
      ).status,
      403,
    );
  }));
test("HTTP generation per-user rate limit", () =>
  serverRun(async ({ call }) => {
    for (let i = 0; i < 10; i++)
      assert.equal(
        (await call("", { method: "POST", body: { report: "STOCK" } })).status,
        201,
      );
    assert.equal(
      (await call("", { method: "POST", body: { report: "STOCK" } })).status,
      429,
    );
  }));
test("HTTP PDF errors remain JSON, never partial PDF", () =>
  serverRun(async ({ db, call }) => {
    db.data = [{ ...sample(), material_name: "Unsupported 😀" }];
    const res = await call("", { method: "POST", body: { report: "STOCK" } }),
      { report: r } = await res.json();
    const file = await call(`/${r.id}/pdf`);
    assert.equal(file.status, 422);
    assert.equal((await file.json()).code, "REPORT_UNSUPPORTED_TEXT");
  }));