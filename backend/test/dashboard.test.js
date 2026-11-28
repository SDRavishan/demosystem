import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_dashboard_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createApp } = await import("../src/app.js");
const { readDashboard, dashboardQuerySchema } =
  await import("../src/dashboard-data.js");
const { pool } = await import("../src/db.js");
after(() => pool.end());
const actors = {
  admin: { id: "a", role: "ADMIN", assignedLocation: null },
  store: { id: "s1", role: "STORE_MANAGER", assignedLocation: "LOC-001" },
  production: {
    id: "p1",
    role: "PRODUCTION_MANAGER",
    assignedLocation: "LOC-001",
  },
  otherStore: { id: "s2", role: "STORE_MANAGER", assignedLocation: "LOC-002" },
  otherProduction: {
    id: "p2",
    role: "PRODUCTION_MANAGER",
    assignedLocation: "LOC-001",
  },
};
const tokens = {
  admin: "a".repeat(64),
  store: "b".repeat(64),
  production: "c".repeat(64),
  otherStore: "d".repeat(64),
  otherProduction: "e".repeat(64),
};
const sha = (s) => createHash("sha256").update(s).digest("hex");
// This test double evaluates fixed fixtures and models a read snapshot. SQL
// shape and binding assertions below are separate; real MySQL locking still
// needs the local multi-account checks in README.
class Database {
  constructor() {
    this.users = Object.values(actors).map((a, i) => ({
      id: a.id,
      role: a.role,
      assigned_location: a.assignedLocation,
      is_active: 1,
      full_name: `User ${a.id}`,
      username: `user${i}`,
      user_number: i + 1,
      email: null,
    }));
    this.locations = [
      { code: "LOC-001", name: "Polgahawela", is_active: 1 },
      { code: "LOC-002", name: "Weeraketiya", is_active: 1 },
      { code: "LOC-003", name: "Inactive", is_active: 0 },
      { code: "LOC-004", name: "Empty", is_active: 1 },
    ];
    this.materials = [
      { code: "M001", name: "Fabric", unit: "m", minimum_stock: 10 },
      { code: "M002", name: "Thread", unit: "rolls", minimum_stock: 5 },
    ];
    this.stock = [
      { location_code: "LOC-001", material_code: "M001", quantity: 9.999 },
      { location_code: "LOC-001", material_code: "M002", quantity: 5 },
      { location_code: "LOC-002", material_code: "M001", quantity: 20 },
      { location_code: "LOC-003", material_code: "M002", quantity: 1 },
    ];
    this.requests = [
      {
        id: 1,
        requested_by: "p1",
        location_code: "LOC-001",
        status: "PENDING",
      },
      {
        id: 2,
        requested_by: "p1",
        location_code: "LOC-001",
        status: "APPROVED",
      },
      {
        id: 3,
        requested_by: "p1",
        location_code: "LOC-001",
        status: "REJECTED",
      },
      {
        id: 4,
        requested_by: "p2",
        location_code: "LOC-001",
        status: "PENDING",
      },
      {
        id: 5,
        requested_by: "p2",
        location_code: "LOC-001",
        status: "PENDING",
      },
      {
        id: 6,
        requested_by: "p1",
        location_code: "LOC-002",
        status: "APPROVED",
      },
    ].map((r) => ({
      ...r,
      material_code: "M001",
      material_name: "Historic Fabric",
      quantity: 2.125,
      unit: "m",
      submitted_date: "2026-11-25",
      required_date: "2026-11-28",
    }));
    this.adjustments = [
      { requested_by: "s1", location_code: "LOC-001", status: "PENDING" },
      { requested_by: "s2", location_code: "LOC-001", status: "PENDING" },
      { requested_by: "s1", location_code: "LOC-002", status: "PENDING" },
    ];
    this.calls = [];
    this.fail = "";
    this.hook = null;
    this.actorHook = null;
    this.destroyed = 0;
    this.released = 0;
    this.rolledBack = 0;
    this.commits = 0;
  }
  copy() {
    return structuredClone({
      users: this.users,
      locations: this.locations,
      materials: this.materials,
      stock: this.stock,
      requests: this.requests,
      adjustments: this.adjustments,
    });
  }
  async getConnection() {
    const db = this;
    let snapshot = null;
    return {
      execute: async (q, v = []) => db.run(q, v, snapshot),
      beginTransaction: async () => {
        db.calls.push({ q: "BEGIN", v: [] });
        snapshot = db.copy();
      },
      commit: async () => {
        db.calls.push({ q: "COMMIT", v: [] });
        db.commits++;
      },
      rollback: async () => {
        db.calls.push({ q: "ROLLBACK", v: [] });
        db.rolledBack++;
      },
      release() {
        db.released++;
      },
      destroy() {
        db.destroyed++;
      },
    };
  }
  execute(q, v = []) {
    return this.run(q, v, null);
  }
  async run(sql, v, database) {
    const q = sql.replace(/\s+/g, " ").trim();
    this.calls.push({ q, v });
    if (this.fail && q.startsWith(this.fail))
      throw Object.assign(new Error("SECRET database details"), {
        code: "ECONNREFUSED",
      });
    const d = database ?? this;
    if (q.includes("FROM auth_sessions s")) {
      const key = Object.keys(tokens).find((k) => sha(tokens[k]) === v[0]);
      const u = key && this.users.find((u) => u.id === actors[key].id);
      const l = u && this.locations.find((l) => l.code === u.assigned_location);
      return [
        [
          ...(u?.is_active && (u.role === "ADMIN" || l?.is_active)
            ? [
                {
                  ...u,
                  token_hash: v[0],
                  csrf_token: "1".repeat(64),
                  remember_me: 0,
                  location_name: l?.name,
                },
              ]
            : []),
        ],
      ];
    }
    if (q.startsWith("UPDATE auth_sessions")) return [{ affectedRows: 1 }];
    if (q.startsWith("SET TRANSACTION")) return [[]];
    if (q.startsWith("SELECT id, full_name")) {
      this.actorHook?.();
      return [this.users.filter((u) => u.id === v[0])];
    }
    if (q.startsWith("SELECT code, name, is_active FROM locations WHERE"))
      return [this.locations.filter((l) => l.code === v[0])];
    if (q === "SELECT code, name, is_active FROM locations ORDER BY code")
      return [d.locations];
    if (q.startsWith("SELECT l.code, l.name, l.is_active, COUNT")) {
      const list = d.locations.filter(
        (l) => !q.includes("WHERE l.code = ?") || l.code === v[0],
      );
      const rows = list.map((l) => {
        const stock = d.stock.filter((s) => s.location_code === l.code);
        return {
          ...l,
          total_materials: stock.length,
          normal_stock: stock.filter(
            (s) =>
              s.quantity >
              d.materials.find((m) => m.code === s.material_code).minimum_stock,
          ).length,
          warning_stock: stock.filter(
            (s) =>
              s.quantity ===
              d.materials.find((m) => m.code === s.material_code).minimum_stock,
          ).length,
          low_stock: stock.filter(
            (s) =>
              s.quantity <
              d.materials.find((m) => m.code === s.material_code).minimum_stock,
          ).length,
        };
      });
      this.hook?.();
      return [rows];
    }
    if (q.startsWith("SELECT s.location_code, l.name AS location_name")) {
      let rows = d.stock
        .filter(
          (s) =>
            !q.includes("AND s.location_code = ?") || s.location_code === v[0],
        )
        .map((s) => {
          const m = d.materials.find((m) => m.code === s.material_code),
            l = d.locations.find((l) => l.code === s.location_code);
          return {
            ...s,
            material_name: m.name,
            minimum_stock: m.minimum_stock,
            unit: m.unit,
            location_name: l.name,
            shortfall: Number((m.minimum_stock - s.quantity).toFixed(3)),
          };
        })
        .filter((s) => s.quantity < s.minimum_stock);
      rows.sort(
        (a, b) =>
          a.location_code.localeCompare(b.location_code) ||
          a.material_name.localeCompare(b.material_name) ||
          a.material_code.localeCompare(b.material_code),
      );
      return [rows];
    }
    if (q.startsWith("SELECT (SELECT COUNT(*) FROM materials)"))
      return [
        [
          {
            total_materials: d.materials.length,
            total_users: d.users.length,
            total_locations: d.locations.length,
            pending_adjustments: d.adjustments.filter(
              (a) => a.status === "PENDING",
            ).length,
          },
        ],
      ];
    if (q.startsWith("SELECT COALESCE(SUM(status = 'PENDING')")) {
      const rows = d.requests.filter(
        (r) =>
          r.location_code === v[0] &&
          (!q.includes("AND requested_by = ?") || r.requested_by === v[1]),
      );
      return [
        [
          {
            pending: rows.filter((r) => r.status === "PENDING").length,
            approved: rows.filter((r) => r.status === "APPROVED").length,
            rejected: rows.filter((r) => r.status === "REJECTED").length,
          },
        ],
      ];
    }
    if (
      q.startsWith(
        "SELECT COUNT(*) AS pending_adjustments FROM stock_adjustment_requests",
      )
    )
      return [
        [
          {
            pending_adjustments: d.adjustments.filter(
              (r) =>
                r.location_code === v[0] &&
                r.requested_by === v[1] &&
                r.status === "PENDING",
            ).length,
          },
        ],
      ];
    if (q.startsWith("SELECT id, DATE_FORMAT(submitted_date"))
      return [
        d.requests
          .filter((r) => r.location_code === v[0] && r.requested_by === v[1])
          .sort((a, b) => b.id - a.id)
          .slice(0, 5),
      ];
    throw new Error(`Unhandled test SQL: ${q}`);
  }
}

test("Admin real-source totals, 3-way status counts, global pending adjustments and locations", async () => {
  const db = new Database(),
    d = await readDashboard(db, actors.admin, {});
  assert.deepEqual(d.stats, {
    totalMaterials: 2,
    totalUsers: 5,
    totalLocations: 4,
    lowStockItems: 2,
    pendingAdjustments: 3,
  });
  assert.deepEqual(d.stockOverview, {
    totalRecords: 4,
    normal: 1,
    warning: 1,
    low: 2,
  });
  assert.equal(d.locations.length, 4);
  assert.equal(d.locationSummary[3].totalMaterials, 0);
  assert.equal(d.lowStock.total, 2);
  assert.equal(d.lowStock.items.length, 2);
  assert.ok(!("recentRequests" in d));
  assert.equal(db.commits, 1);
  assert.equal(db.released, 1);
});
test("Admin selection changes only chart; cards, low list and summary stay global", async () => {
  const db = new Database(),
    d = await readDashboard(db, actors.admin, { location: "LOC-002" });
  assert.deepEqual(d.stockOverview, {
    totalRecords: 1,
    normal: 1,
    warning: 0,
    low: 0,
  });
  assert.equal(d.stats.totalUsers, 5);
  assert.equal(d.stats.totalMaterials, 2);
  assert.equal(d.stats.pendingAdjustments, 3);
  assert.equal(d.stats.lowStockItems, 2);
  assert.equal(d.lowStock.items.length, 2);
  assert.equal(d.lowStock.total, 2);
  assert.equal(d.locationSummary.length, 4);
  assert.equal(d.locations.length, 4);
  assert.equal(d.scope.locationName, "Weeraketiya");
});
test("Admin can inspect inactive location historical stock", async () => {
  const d = await readDashboard(new Database(), actors.admin, {
    location: "LOC-003",
  });
  assert.equal(d.scope.isActive, false);
  assert.equal(d.stockOverview.low, 1);
  assert.equal(d.lowStock.total, 2);
});
test("Store location scope includes all incoming material requests, but own adjustment requests", async () => {
  const db = new Database(),
    d = await readDashboard(db, actors.store, {});
  assert.equal(d.scope.locationCode, "LOC-001");
  assert.deepEqual(d.stats, {
    totalMaterials: 2,
    pendingRequests: 3,
    lowStockItems: 1,
    pendingAdjustments: 1,
  });
  assert.equal(d.locations.length, 1);
  assert.equal(d.locationSummary.length, 1);
  assert.ok(d.lowStock.items.every((i) => i.locationCode === "LOC-001"));
  assert.ok(!("totalUsers" in d.stats));
  assert.ok(!("recentRequests" in d));
});
test("Production sees only own material requests and own location stock", async () => {
  const db = new Database(),
    d = await readDashboard(db, actors.production, {});
  assert.deepEqual(d.stats, {
    totalMaterials: 2,
    pendingRequests: 1,
    approvedRequests: 1,
    rejectedRequests: 1,
  });
  assert.deepEqual(
    d.recentRequests.map((r) => r.id),
    ["REQ-000003", "REQ-000002", "REQ-000001"],
  );
  assert.equal(d.recentRequests[0].materialName, "Historic Fabric");
  assert.equal(d.locations.length, 1);
  assert.ok(
    !db.calls.some(
      (c) =>
        c.q.includes("stock_transactions") ||
        c.q.includes("stock_adjustment_requests") ||
        c.q.includes("stock_transfers"),
    ),
  );
  assert.ok(!("pendingAdjustments" in d.stats));
});
for (const role of ["store", "production"])
  for (const location of ["LOC-002", "LOC-003", "UNKNOWN"])
    test(`${role} cannot read other location ${location}`, async () => {
      await assert.rejects(
        readDashboard(new Database(), actors[role], { location }),
        (e) => e.status === 403,
      );
    });
for (const role of ["store", "production"])
  for (const location of ["ALL", "LOC-001"])
    test(`${role} allowed ${location} normalizes own location`, async () => {
      const d = await readDashboard(new Database(), actors[role], { location });
      assert.equal(d.scope.locationCode, "LOC-001");
    });
for (const body of [
  { location: "' OR 1=1 --" },
  { location: ["ALL", "LOC-001"] },
  { location: "" },
  { location: "x".repeat(21) },
  { role: "ADMIN" },
  { location: "ALL", userId: "a" },
  { page: "2" },
])
  test(`strict validation ${JSON.stringify(body)}`, () =>
    assert.equal(dashboardQuerySchema.safeParse(body).success, false));
test("unknown admin location gives explicit unavailable error", async () =>
  assert.rejects(
    readDashboard(new Database(), actors.admin, { location: "UNKNOWN" }),
    (e) => e.status === 404,
  ));
for (const mode of [
  "disabled",
  "role",
  "reassigned",
  "no-location",
  "inactive-location",
  "missing-location",
])
  test(`recheck current Store permissions: ${mode}`, async () => {
    const db = new Database(),
      u = db.users.find((u) => u.id === "s1");
    if (mode === "disabled") u.is_active = 0;
    if (mode === "role") u.role = "ADMIN";
    if (mode === "reassigned") u.assigned_location = "LOC-002";
    if (mode === "no-location") u.assigned_location = null;
    if (mode === "inactive-location") db.locations[0].is_active = 0;
    if (mode === "missing-location") db.locations.shift();
    await assert.rejects(
      readDashboard(db, actors.store, {}),
      (e) => e.status === 403,
    );
    assert.equal(db.rolledBack, 1);
    assert.equal(db.released, 1);
  });
test("role change between authentication and read fails closed", async () => {
  const db = new Database();
  db.actorHook = () => {
    db.users[0].role = "PRODUCTION_MANAGER";
  };
  await assert.rejects(
    readDashboard(db, actors.admin, {}),
    (e) => e.code === "DASHBOARD_ACCESS_CHANGED",
  );
});
test("stock transitions immediately update card/bar/list on next request", async () => {
  const db = new Database();
  let d = await readDashboard(db, actors.store, {});
  assert.equal(d.stockOverview.low, 1);
  db.stock[0].quantity = 10;
  d = await readDashboard(db, actors.store, {});
  assert.equal(d.stockOverview.low, 0);
  assert.equal(d.stockOverview.warning, 2);
  assert.equal(d.lowStock.items.length, 0);
  db.stock[0].quantity = 10.001;
  d = await readDashboard(db, actors.store, {});
  assert.equal(d.stockOverview.normal, 1);
  assert.equal(d.stockOverview.warning, 1);
});
test("approval updates production request counts and recent list, without stock history access", async () => {
  const db = new Database();
  db.requests[0].status = "APPROVED";
  const d = await readDashboard(db, actors.production, {});
  assert.equal(d.stats.pendingRequests, 0);
  assert.equal(d.stats.approvedRequests, 2);
  assert.equal(d.recentRequests[2].status, "APPROVED");
});
test("current minimum, including equal decimal threshold, drives the dashboard", async () => {
  const db = new Database();
  db.materials[0].minimum_stock = 9.999;
  const d = await readDashboard(db, actors.store, {});
  assert.equal(d.stockOverview.warning, 2);
  assert.equal(d.stats.lowStockItems, 0);
});
test("registered zero stock is Low; absent material/location pair is not fabricated", async () => {
  const db = new Database();
  db.stock[0].quantity = 0;
  const d = await readDashboard(db, actors.store, {});
  assert.equal(d.stats.totalMaterials, 2);
  assert.equal(d.lowStock.items[0].quantity, 0);
  assert.equal(d.lowStock.items[0].shortfall, 10);
  const empty = await readDashboard(db, actors.admin, { location: "LOC-004" });
  assert.deepEqual(empty.stockOverview, {
    totalRecords: 0,
    normal: 0,
    warning: 0,
    low: 0,
  });
});
test("low list includes every matching row without top-20 truncation", async () => {
  const db = new Database();
  db.stock = Array.from({ length: 27 }, (_, i) => {
    const code = `M${i + 10}`;
    db.materials.push({
      code,
      name: `Fabric ${i}`,
      unit: "m",
      minimum_stock: 10,
    });
    return { location_code: "LOC-001", material_code: code, quantity: 1 };
  });
  const d = await readDashboard(db, actors.store, {});
  assert.equal(d.lowStock.total, 27);
  assert.equal(d.lowStock.items.length, 27);
  assert.equal(d.stockOverview.low, 27);
});
test("recent requests capped at 5 and sorted newest first", async () => {
  const db = new Database();
  for (let id = 10; id < 20; id++) db.requests.push({ ...db.requests[0], id });
  const d = await readDashboard(db, actors.production, {});
  assert.deepEqual(
    d.recentRequests.map((r) => r.id),
    ["REQ-000019", "REQ-000018", "REQ-000017", "REQ-000016", "REQ-000015"],
  );
  assert.equal(d.stats.pendingRequests, 11);
});
test("empty database has zeros without demo fallbacks", async () => {
  const db = new Database();
  db.stock = [];
  db.requests = [];
  db.adjustments = [];
  db.materials = [];
  const d = await readDashboard(db, actors.production, {});
  assert.deepEqual(d.stats, {
    totalMaterials: 0,
    pendingRequests: 0,
    approvedRequests: 0,
    rejectedRequests: 0,
  });
  assert.deepEqual(d.recentRequests, []);
  assert.equal(d.lowStock.items.length, 0);
});
test("no stock/request writes; shared actor/location locks precede read queries in one repeatable transaction", async () => {
  const db = new Database();
  await readDashboard(db, actors.store, {});
  assert.equal(
    db.calls[0].q,
    "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ",
  );
  assert.equal(db.calls[1].q, "BEGIN");
  assert.match(db.calls[2].q, /FROM users WHERE id = \? FOR SHARE$/);
  assert.match(db.calls[3].q, /FROM locations WHERE code = \? FOR SHARE$/);
  assert.equal(db.calls.at(-1).q, "COMMIT");
  assert.ok(!db.calls.some((c) => /^(INSERT|UPDATE|DELETE)/.test(c.q)));
  const scopeQueries = db.calls.filter(
    (c) =>
      c.q.includes("WHERE l.code = ?") ||
      c.q.includes("AND s.location_code = ?"),
  );
  assert.ok(scopeQueries.every((c) => c.v[0] === "LOC-001"));
});
test("snapshot keeps cards and low list aligned if another transaction changes stock mid-collection", async () => {
  const db = new Database();
  db.hook = () => {
    db.stock[0].quantity = 100;
  };
  const d = await readDashboard(db, actors.store, {});
  assert.equal(d.stats.lowStockItems, 1);
  assert.equal(d.lowStock.items[0].quantity, 9.999);
});
test("read failure rolls back and releases connection", async () => {
  const db = new Database();
  db.fail = "SELECT s.location_code";
  await assert.rejects(
    readDashboard(db, actors.store, {}),
    (e) => e.code === "ECONNREFUSED",
  );
  assert.equal(db.rolledBack, 1);
  assert.equal(db.released, 1);
  assert.equal(db.commits, 0);
});
test("failure before transaction begins still releases connection", async () => {
  const db = new Database();
  db.fail = "SET TRANSACTION";
  await assert.rejects(readDashboard(db, actors.admin, {}));
  assert.equal(db.rolledBack, 0);
  assert.equal(db.released, 1);
});

async function withServer(fn) {
  const db = new Database(),
    app = createApp(db, {
      origin: "http://localhost:5173",
      production: false,
      cookieName: "sumithra_sid",
      trustProxyHops: 0,
    }),
    server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path = "/api/dashboard", actor = "admin", method = "GET") =>
    fetch(base + path, {
      method,
      headers: {
        ...(tokens[actor] ? { Cookie: `sumithra_sid=${tokens[actor]}` } : {}),
      },
    });
  try {
    await fn({ db, call });
  } finally {
    await new Promise((r) => server.close(r));
  }
}
for (const role of ["admin", "store", "production"])
  test(`real auth middleware + dashboard route ${role}`, () =>
    withServer(async ({ call }) => {
      const res = await call("/api/dashboard", role);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const data = await res.json();
      assert.equal(data.dashboard.role, actors[role].role);
      assert.ok(!JSON.stringify(data).includes("password"));
    }));
test("unauthenticated route returns 401", () =>
  withServer(async ({ call }) =>
    assert.equal((await call("/api/dashboard", "none")).status, 401),
  ));
for (const role of ["store", "production"])
  test(`HTTP location tampering denied for ${role}`, () =>
    withServer(async ({ call }) =>
      assert.equal(
        (await call("/api/dashboard?location=LOC-002", role)).status,
        403,
      ),
    ));
test("HTTP malformed query, array location and role tampering rejected", () =>
  withServer(async ({ call }) => {
    for (const query of [
      "location=%27%20OR%201%3D1",
      "location=ALL&role=ADMIN",
      "location=ALL&location=LOC-001",
    ])
      assert.equal((await call(`/api/dashboard?${query}`)).status, 400);
  }));
test("HTTP DB failure is actionable and does not expose SQL, passwords or stack", () =>
  withServer(async ({ db, call }) => {
    db.fail = "SELECT s.location_code";
    const res = await call();
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, "SERVICE_UNAVAILABLE");
    assert.ok(!JSON.stringify(body).includes("SECRET"));
    assert.ok(!JSON.stringify(body).includes("SELECT"));
  }));

test("switching Admin chart locations never filters global summaries or low-stock rows", async () => {
  const db = new Database();
  const all = await readDashboard(db, actors.admin, { location: "ALL" });
  for (const location of ["LOC-001", "LOC-002", "LOC-003", "LOC-004"]) {
    const selected = await readDashboard(db, actors.admin, { location });
    assert.deepEqual(selected.locationSummary, all.locationSummary);
    assert.deepEqual(selected.lowStock, all.lowStock);
    assert.deepEqual(selected.stats, all.stats);
    const summary = all.locationSummary.find(
      (row) => row.locationCode === location,
    );
    assert.equal(selected.stockOverview.normal, summary.normalStock);
    assert.equal(selected.stockOverview.warning, summary.warningStock);
    assert.equal(selected.stockOverview.low, summary.lowStockItems);
  }
  const lowQuery = db.calls.find((c) =>
    c.q.startsWith("SELECT s.location_code, l.name AS location_name"),
  );
  assert.match(
    lowQuery.q,
    /ORDER BY s.location_code, m.name, s.material_code$/,
  );
  assert.ok(!lowQuery.q.includes("LIMIT 20"));
  assert.deepEqual(lowQuery.v, []);
});
test("Admin low-stock rows group by location and material name", async () => {
  const db = new Database();
  db.stock[1].quantity = 1;
  const d = await readDashboard(db, actors.admin, { location: "LOC-002" });
  assert.deepEqual(
    d.lowStock.items.map((row) => `${row.locationCode}:${row.materialName}`),
    ["LOC-001:Fabric", "LOC-001:Thread", "LOC-003:Thread"],
  );
});