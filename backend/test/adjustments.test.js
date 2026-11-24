import { test, before, beforeEach, afterEach, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_adjustments_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createApp } = await import("../src/app.js");
const { pool } = await import("../src/db.js");
const { today } = await import("../src/stock-values.js");
const origin = "http://localhost:5173",
  password = "Adjustment test long password";
const config = {
  origin,
  production: false,
  cookieName: "sumithra_sid",
  trustProxyHops: 0,
};
// In-memory serialization model, not a proof of actual MySQL row-lock behavior.
class StockDatabase {
  constructor() {
    this.wait = Promise.resolve();
    this.reset();
  }
  reset() {
    this.users = [];
    this.sessions = new Map();
    this.stocks = [];
    this.history = [];
    this.operations = [];
    this.outbox = [];
    this.calls = [];
    this.material = {
      code: "M001",
      name: "Cotton",
      unit: "m",
      minimum_stock: "10.000",
      category_name: "Fabric",
    };
    this.locationActive = 1;
    this.failAt = "";
    this.commitLost = false;
    this.revoke = false;
    this.fail = false;
    this.deadlock = false;
  }
  async getConnection() {
    let unlock,
      snapshot,
      committed = false;
    return {
      beginTransaction: async () => {
        const prior = this.wait;
        this.wait = new Promise((resolve) => {
          unlock = resolve;
        });
        await prior;
        snapshot = structuredClone({
          stocks: this.stocks,
          history: this.history,
          operations: this.operations,
          outbox: this.outbox,
        });
      },
      execute: this.execute.bind(this),
      commit: async () => {
        committed = true;
        if (this.commitLost) {
          this.commitLost = false;
          throw Object.assign(new Error("lost COMMIT response"), {
            code: "ECONNRESET",
          });
        }
      },
      rollback: async () => {
        if (!committed && snapshot) Object.assign(this, snapshot);
      },
      release() {
        unlock?.();
        unlock = null;
      },
      destroy() {},
    };
  }
  async execute(sql, values = []) {
    const q = sql.replace(/\s+/g, " ").trim();
    this.calls.push({ q, values });
    if (this.fail)
      throw Object.assign(new Error("secret SQL credentials"), {
        code: "ECONNREFUSED",
      });
    if (this.failAt && q.startsWith(this.failAt)) {
      this.failAt = "";
      throw Object.assign(new Error("injected outage"), { code: "ECONNRESET" });
    }
    if (q.includes("WHERE u.username = ?"))
      return [this.users.filter((u) => u.username === values[0])];
    if (q.includes("FROM users WHERE id = ? FOR SHARE"))
      return [this.users.filter((u) => u.id === values[0])];
    if (q.startsWith("SELECT is_active FROM locations"))
      return [[{ is_active: this.locationActive }]];
    if (q.startsWith("INSERT INTO auth_sessions")) {
      const [token_hash, user_id, csrf_token, remember_me] = values;
      this.sessions.set(token_hash, {
        token_hash,
        user_id,
        csrf_token,
        remember_me,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.includes("FROM auth_sessions s")) {
      const session = this.sessions.get(values[0]),
        user = this.users.find((u) => u.id === session?.user_id);
      return [session && user?.is_active ? [{ ...user, ...session }] : []];
    }
    if (q.startsWith("UPDATE auth_sessions")) return [{ affectedRows: 1 }];
    if (q.startsWith("SELECT id, full_name, role, assigned_location")) {
      if (this.deadlock) {
        this.deadlock = false;
        throw Object.assign(new Error("deadlock"), {
          code: "ER_LOCK_DEADLOCK",
        });
      }
      if (this.revoke)
        this.users.find((u) => u.id === values[0]).assigned_location =
          "LOC-002";
      return [this.users.filter((u) => u.id === values[0])];
    }
    if (q.startsWith("SELECT code, name, is_active FROM locations"))
      return [
        [{ code: values[0], name: values[0], is_active: this.locationActive }],
      ];
    if (q.startsWith("SELECT request_hash, response_json"))
      return [
        this.operations.filter(
          (o) => o.actor_id === values[0] && o.request_key === values[1],
        ),
      ];
    if (q.startsWith("SELECT code, name, unit, minimum_stock FROM materials"))
      return [this.material?.code === values[0] ? [this.material] : []];
    if (q.startsWith("INSERT INTO warehouse_stock")) {
      if (
        !this.stocks.some(
          (s) => s.location_code === values[0] && s.material_code === values[1],
        )
      )
        this.stocks.push({
          location_code: values[0],
          material_code: values[1],
          quantity: "0.000",
          version: 0,
          low_alert_open: 0,
        });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT quantity, version, low_alert_open"))
      return [
        this.stocks.filter(
          (s) => s.location_code === values[0] && s.material_code === values[1],
        ),
      ];
    if (q.startsWith("UPDATE warehouse_stock")) {
      const row = this.stocks.find(
        (s) => s.location_code === values[2] && s.material_code === values[3],
      );
      row.quantity = values[0];
      row.version++;
      row.low_alert_open = Number(values[1]);
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("INSERT INTO stock_transactions")) {
      const [
        date,
        type,
        location_code,
        material_code,
        material_name,
        quantity,
        unit,
        previous_quantity,
        new_quantity,
        performed_by,
        performed_by_name,
        notes,
      ] = values;
      const id = (this.history.at(-1)?.id ?? 0) + 1;
      this.history.push({
        id,
        date,
        type,
        location_code,
        material_code,
        material_name,
        quantity,
        unit,
        previous_quantity,
        new_quantity,
        performed_by,
        performed_by_name,
        notes,
        created_at: new Date().toISOString(),
      });
      return [{ insertId: id, affectedRows: 1 }];
    }
    if (q.startsWith("INSERT INTO stock_alert_outbox")) {
      this.outbox.push({
        transaction_id: values[0],
        payload_json: JSON.parse(values[1]),
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("INSERT INTO stock_operations")) {
      const [actor_id, request_key, request_hash, response_json] = values;
      assert.ok(
        !this.operations.some(
          (o) => o.actor_id === actor_id && o.request_key === request_key,
        ),
      );
      this.operations.push({
        actor_id,
        request_key,
        request_hash,
        response_json: JSON.parse(response_json),
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT s.location_code")) {
      const actor = this.users.find((u) => u.id === values[0]);
      return [
        this.stocks
          .filter(
            (s) =>
              actor?.is_active &&
              (actor.role === "ADMIN" ||
                (["STORE_MANAGER", "PRODUCTION_MANAGER"].includes(actor.role) &&
                  actor.assigned_location === s.location_code &&
                  this.locationActive)),
          )
          .filter(
            (s) =>
              !q.includes("AND s.location_code = ?") ||
              s.location_code === values[1],
          )
          .map((s) => ({
            ...s,
            material_name: this.material.name,
            unit: this.material.unit,
            minimum_stock: this.material.minimum_stock,
            category_name: this.material.category_name,
            location_name: s.location_code,
          })),
      ];
    }
    if (q.startsWith("SELECT t.*, DATE_FORMAT")) {
      const actor = this.users.find((u) => u.id === values[0]);
      let index = 1;
      let rows = this.history.filter(
        (t) =>
          actor?.is_active &&
          (actor.role === "ADMIN" ||
            (actor.role === "STORE_MANAGER" &&
              actor.assigned_location === t.location_code &&
              this.locationActive)),
      );
      for (const [condition, predicate] of [
        ["AND t.location_code = ?", (t, v) => t.location_code === v],
        ["AND t.transaction_date >= ?", (t, v) => t.date >= v],
        ["AND t.transaction_date <= ?", (t, v) => t.date <= v],
        ["AND t.type = ?", (t, v) => t.type === v],
        ["AND t.id < ?", (t, v) => t.id < v],
      ])
        if (q.includes(condition)) {
          const value = values[index++];
          rows = rows.filter((t) => predicate(t, value));
        }
      return [
        rows
          .sort((a, b) => b.id - a.id)
          .slice(0, Number(/LIMIT (\d+)$/.exec(q)[1])),
      ];
    }
    throw new Error(`Unexpected mock query: ${q}`);
  }
}
class Database extends StockDatabase {
  reset() {
    super.reset();
    this.material = {
      code: "M001",
      name: "Cotton Fabric",
      unit: "m",
      minimum_stock: "50.000",
      category_name: "Fabric",
    };
    this.adjustments = [];
    this.adjustmentOps = [];
    this.nextAdjustmentId = 1;
    this.forcePendingDuplicate = false;
    this.demoteActor = false;
  }
  async getConnection() {
    let unlock,
      snapshot,
      committed = false;
    return {
      beginTransaction: async () => {
        const previous = this.wait;
        this.wait = new Promise((resolve) => {
          unlock = resolve;
        });
        await previous;
        snapshot = structuredClone({
          stocks: this.stocks,
          history: this.history,
          operations: this.operations,
          outbox: this.outbox,
          adjustments: this.adjustments,
          adjustmentOps: this.adjustmentOps,
        });
      },
      execute: this.execute.bind(this),
      commit: async () => {
        committed = true;
        if (this.commitLost) {
          this.commitLost = false;
          throw Object.assign(new Error("lost COMMIT reply"), {
            code: "ECONNRESET",
          });
        }
      },
      rollback: async () => {
        if (!committed && snapshot) Object.assign(this, snapshot);
      },
      release() {
        unlock?.();
        unlock = null;
      },
      destroy() {},
    };
  }
  async execute(sql, values = []) {
    const q = sql.replace(/\s+/g, " ").trim();
    if (
      this.demoteActor &&
      q.startsWith("SELECT id, full_name, role, assigned_location")
    )
      this.users.find((u) => u.id === values[0]).role = "PRODUCTION_MANAGER";
    const snapshotQuery =
      q.startsWith("SELECT s.location_code") &&
      q.includes("WHERE actor.role = 'STORE_MANAGER'");
    const isAdjustment =
      q.includes("stock_adjustment_requests") ||
      q.includes("stock_adjustment_operations") ||
      q.startsWith("SELECT id FROM users WHERE role = 'ADMIN'") ||
      snapshotQuery;
    if (!isAdjustment || q.startsWith("SELECT t.*, DATE_FORMAT")) {
      const result = await super.execute(sql, values);
      if (q.startsWith("SELECT t.*, DATE_FORMAT"))
        result[0] = result[0].map((t) => ({
          ...t,
          adjustment_request_id:
            this.adjustments.find((a) => a.applied_transaction_id === t.id)
              ?.id ?? null,
        }));
      return result;
    }
    this.calls.push({ q, values });
    if (this.fail)
      throw Object.assign(new Error("secret SQL credentials"), {
        code: "ECONNREFUSED",
      });
    if (this.failAt && q.startsWith(this.failAt)) {
      this.failAt = "";
      throw Object.assign(new Error("injected failure"), {
        code: "ECONNRESET",
      });
    }
    if (q.startsWith("SELECT id FROM users WHERE role = 'ADMIN'"))
      return [this.users.filter((u) => u.role === "ADMIN" && u.is_active)];
    if (snapshotQuery) {
      const actor = this.users.find((u) => u.id === values[0]);
      return [
        this.stocks
          .filter(
            (s) =>
              actor?.is_active &&
              actor.role === "STORE_MANAGER" &&
              this.locationActive &&
              s.location_code === actor.assigned_location &&
              s.material_code === values[1],
          )
          .map((s) => ({
            ...s,
            material_name: this.material.name,
            unit: this.material.unit,
            minimum_stock: this.material.minimum_stock,
            category_name: "Fabric",
            location_name: s.location_code,
          })),
      ];
    }
    if (q.startsWith("SELECT operation_hash, kind, adjustment_id"))
      return [
        this.adjustmentOps.filter(
          (o) => o.actor_id === values[0] && o.request_key === values[1],
        ),
      ];
    if (q.startsWith("INSERT INTO stock_adjustment_operations")) {
      const [actor_id, request_key, operation_hash, kind, adjustment_id] =
        values;
      assert.ok(
        !this.adjustmentOps.some(
          (o) => o.actor_id === actor_id && o.request_key === request_key,
        ),
      );
      this.adjustmentOps.push({
        actor_id,
        request_key,
        operation_hash,
        kind,
        adjustment_id,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT id FROM stock_adjustment_requests"))
      return [
        this.adjustments
          .filter(
            (r) =>
              r.location_code === values[0] &&
              r.material_code === values[1] &&
              r.status === "PENDING",
          )
          .map((r) => ({ id: r.id })),
      ];
    if (q.startsWith("INSERT INTO stock_adjustment_requests")) {
      const [
        requested_by,
        requested_by_name,
        location_code,
        location_name,
        material_code,
        material_name,
        unit,
        system_quantity,
        physical_quantity,
        stock_version,
        reason,
        submitted_date,
      ] = values;
      if (
        this.forcePendingDuplicate ||
        this.adjustments.some(
          (r) =>
            r.location_code === location_code &&
            r.material_code === material_code &&
            r.status === "PENDING",
        )
      )
        throw Object.assign(new Error("duplicate"), {
          code: "ER_DUP_ENTRY",
          sqlMessage: "duplicate uq_pending_adjustment",
        });
      const id = this.nextAdjustmentId++;
      this.adjustments.push({
        id,
        requested_by,
        requested_by_name,
        location_code,
        location_name,
        material_code,
        material_name,
        unit,
        system_quantity,
        physical_quantity,
        stock_version,
        reason,
        submitted_date,
        submitted_day: submitted_date,
        created_at: new Date().toISOString(),
        status: "PENDING",
        version: 1,
        reviewed_by: null,
        reviewed_by_name: null,
        reviewed_at: null,
        rejection_reason: "",
        applied_transaction_id: null,
      });
      return [{ affectedRows: 1, insertId: id }];
    }
    if (
      q.startsWith(
        "SELECT id, location_code, material_code FROM stock_adjustment_requests",
      ) ||
      q.startsWith("SELECT * FROM stock_adjustment_requests")
    )
      return [
        structuredClone(this.adjustments.filter((r) => r.id === values[0])),
      ];
    if (q.startsWith("UPDATE stock_adjustment_requests SET status")) {
      const [
        status,
        reviewed_by,
        reviewed_by_name,
        rejection_reason,
        applied_transaction_id,
        id,
        version,
      ] = values;
      const row = this.adjustments.find(
        (r) => r.id === id && r.status === "PENDING" && r.version === version,
      );
      if (!row) return [{ affectedRows: 0 }];
      Object.assign(row, {
        status,
        reviewed_by,
        reviewed_by_name,
        rejection_reason,
        applied_transaction_id,
        reviewed_at: new Date().toISOString(),
        version: version + 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT r.*, DATE_FORMAT")) {
      assert.ok(q.includes("r.requested_by = viewer.id"));
      assert.ok(q.includes("viewer.assigned_location = r.location_code"));
      const actor = this.users.find((u) => u.id === values[0]);
      let index = 1;
      let rows = this.adjustments.filter(
        (r) =>
          actor?.is_active &&
          (actor.role === "ADMIN" ||
            (actor.role === "STORE_MANAGER" &&
              this.locationActive &&
              r.requested_by === actor.id &&
              r.location_code === actor.assigned_location)),
      );
      for (const [condition, predicate] of [
        ["AND r.status = ?", (r, v) => r.status === v],
        ["AND r.location_code = ?", (r, v) => r.location_code === v],
        ["AND r.submitted_date >= ?", (r, v) => r.submitted_date >= v],
        ["AND r.submitted_date <= ?", (r, v) => r.submitted_date <= v],
        ["AND r.id < ?", (r, v) => r.id < v],
        ["AND r.id = ?", (r, v) => r.id === v],
      ])
        if (q.includes(condition)) {
          const value = values[index++];
          rows = rows.filter((r) => predicate(r, value));
        }
      if (q.includes("LOCATE(")) {
        const query = values[index];
        rows = rows.filter(
          (r) =>
            r.material_code.toLowerCase().includes(query) ||
            r.material_name.toLowerCase().includes(query),
        );
      }
      rows = rows.sort((a, b) => b.id - a.id);
      const limit = /LIMIT (\d+)/.exec(q);
      if (limit) rows = rows.slice(0, Number(limit[1]));
      return [
        rows.map((r) => {
          const stock = this.stocks.find(
            (s) =>
              s.location_code === r.location_code &&
              s.material_code === r.material_code,
          );
          return {
            ...structuredClone(r),
            current_quantity: stock?.quantity ?? null,
            current_stock_version: stock?.version ?? null,
            current_unit: this.material?.unit,
            location_active: this.locationActive,
          };
        }),
      ];
    }
    throw new Error(`Unexpected adjustment query ${q}`);
  }
}
const db = new Database();
let server, base, hash;
before(async () => {
  hash = await bcrypt.hash(password, 4);
});
beforeEach(async () => {
  db.reset();
  db.users = [
    ["admin", "ADMIN", "LOC-003"],
    ["admin2", "ADMIN", "LOC-002"],
    ["store", "STORE_MANAGER", "LOC-001"],
    ["store2", "STORE_MANAGER", "LOC-001"],
    ["other", "STORE_MANAGER", "LOC-002"],
    ["production", "PRODUCTION_MANAGER", "LOC-001"],
  ].map(([username, role, assigned_location], i) => ({
    id: username,
    username,
    role,
    assigned_location,
    full_name: username + " name",
    user_number: i + 1,
    is_active: 1,
    location_active: 1,
    password_hash: hash,
  }));
  server = createApp(db, config).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});
after(async () => {
  await pool.end();
});
async function request(
  path,
  { method = "GET", body, cookie, csrf, requestOrigin = origin } = {},
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      Origin: requestOrigin,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, data: await response.json() };
}
async function login(username = "store") {
  const r = await request("/auth/login", {
    method: "POST",
    body: { username, password },
  });
  assert.equal(r.response.status, 200);
  return {
    cookie: r.response.headers.get("set-cookie").split(";")[0],
    csrf: r.data.csrfToken,
  };
}
async function move(
  s,
  { type = "STOCK_IN", quantity = 100, locationCode = "LOC-001" } = {},
) {
  return request("/stock/movements", {
    ...s,
    method: "POST",
    body: {
      requestId: randomUUID(),
      type,
      quantity,
      locationCode,
      materialCode: "M001",
      date: today(),
      notes: "",
    },
  });
}
const form = (fields = {}) => ({
  requestId: randomUUID(),
  locationCode: "LOC-001",
  materialCode: "M001",
  systemQuantity: 100,
  physicalQuantity: 40,
  stockVersion: 1,
  reason: "Warehouse physical count",
  ...fields,
});
const submit = (s, body = form()) =>
  request("/stock-adjustments", { ...s, method: "POST", body });
const review = (s, id, fields = {}) =>
  request(`/stock-adjustments/${id}/status`, {
    ...s,
    method: "PUT",
    body: {
      requestId: randomUUID(),
      status: "APPROVED",
      version: 1,
      rejectionReason: "",
      ...fields,
    },
  });
async function setup(fields = {}) {
  const store = await login();
  assert.equal((await move(store)).response.status, 201);
  const body = form(fields),
    r = await submit(store, body);
  assert.equal(r.response.status, 201);
  return { store, id: r.data.request.id, body, request: r.data.request };
}

test("empty adjustment tables do not load browser/demo entries", async () => {
  assert.deepEqual(
    (await request("/stock-adjustments", await login())).data.requests,
    [],
  );
});
test("snapshot returns fresh quantity/version only at the Store assigned location", async () => {
  const s = await login();
  await move(s);
  const snap = await request("/stock-adjustments/snapshot/M001", s);
  assert.equal(snap.data.snapshot.quantity, 100);
  assert.equal(snap.data.snapshot.version, 1);
  assert.equal(
    (await request("/stock-adjustments/snapshot/M001", await login("other")))
      .response.status,
    404,
  );
  assert.equal(
    (await request("/stock-adjustments/snapshot/M001", await login("admin")))
      .response.status,
    403,
  );
});
test("submit saves server snapshots with ADJ ID without changing quantity/history", async () => {
  const { id, request: r } = await setup();
  assert.equal(id, "ADJ-000001");
  assert.equal(r.status, "PENDING");
  assert.equal(r.requestedBy, "store");
  assert.equal(r.unit, "m");
  assert.equal(r.stockVersion, 1);
  assert.equal(r.difference, -60);
  assert.equal(db.stocks[0].quantity, "100.000");
  assert.equal(db.history.length, 1);
  assert.equal(db.adjustmentOps.length, 1);
});
test("Admin reads all requests while Store reads only own requests at current location", async () => {
  const { store, id } = await setup(),
    admin = await login("admin"),
    same = await login("store2"),
    other = await login("other");
  assert.equal(
    (await request("/stock-adjustments", admin)).data.requests.length,
    1,
  );
  assert.equal(
    (await request(`/stock-adjustments/${id}`, store)).response.status,
    200,
  );
  for (const s of [same, other]) {
    assert.deepEqual(
      (await request("/stock-adjustments", s)).data.requests,
      [],
    );
    assert.equal(
      (await request(`/stock-adjustments/${id}`, s)).response.status,
      404,
    );
  }
  assert.equal(
    (await request("/stock-adjustments?location=LOC-002", store)).response
      .status,
    403,
  );
});
test("Production and anonymous users cannot access adjustment API", async () => {
  const prod = await login("production");
  for (const s of [{}, prod])
    for (const [path, method] of [
      ["/stock-adjustments", "GET"],
      ["/stock-adjustments/ADJ-000001", "GET"],
      ["/stock-adjustments/snapshot/M001", "GET"],
      ["/stock-adjustments", "POST"],
      ["/stock-adjustments/ADJ-000001/status", "PUT"],
    ])
      assert.equal(
        (
          await request(path, {
            ...s,
            method,
            body: method === "GET" ? undefined : {},
          })
        ).response.status,
        s.cookie ? 403 : 401,
      );
});
test("Admin cannot submit and Store cannot approve/reject", async () => {
  const { store, id } = await setup();
  assert.equal((await submit(await login("admin"))).response.status, 403);
  assert.equal((await review(store, id)).response.status, 403);
});
test("a stock record is required; another location cannot be forged in a submission", async () => {
  const s = await login();
  assert.equal((await submit(s)).data.code, "ADJUSTMENT_STOCK_MISSING");
  await move(s);
  assert.equal(
    (await submit(s, form({ locationCode: "LOC-002" }))).response.status,
    403,
  );
  assert.equal(db.adjustments.length, 0);
});
test("quantities, snapshot version, reason and spoofed metadata are validated", async () => {
  const s = await login();
  await move(s);
  for (const fields of [
    { physicalQuantity: -1 },
    { physicalQuantity: 0.0001 },
    { physicalQuantity: 1000000000 },
    { physicalQuantity: "1" },
    { systemQuantity: -1 },
    { stockVersion: 0 },
    { reason: " " },
    { reason: "x".repeat(501) },
    { unit: "kg" },
    { requestedBy: "admin" },
    { status: "APPROVED" },
    { materialCode: "' OR 1=1" },
    { requestId: "bad" },
  ])
    assert.equal(
      (await submit(s, form(fields))).response.status,
      400,
      JSON.stringify(fields),
    );
  assert.equal(db.adjustments.length, 0);
});
test("matching quantities do not create an adjustment", async () => {
  const s = await login();
  await move(s);
  assert.equal(
    (await submit(s, form({ physicalQuantity: 100 }))).data.code,
    "ADJUSTMENT_NO_DIFFERENCE",
  );
  assert.equal(db.adjustments.length, 0);
});
test("stale or forged system quantity/version cannot be accepted", async () => {
  const s = await login();
  await move(s);
  for (const f of [{ stockVersion: 2 }, { systemQuantity: 99 }])
    assert.equal(
      (await submit(s, form(f))).data.code,
      "ADJUSTMENT_STOCK_CHANGED",
    );
  assert.equal(db.adjustments.length, 0);
});
test("only one Pending request exists per location/material, across Store accounts", async () => {
  const { store } = await setup();
  assert.equal((await submit(store)).data.code, "ADJUSTMENT_PENDING");
  assert.equal(
    (await submit(await login("store2"))).data.code,
    "ADJUSTMENT_PENDING",
  );
  assert.equal(db.adjustments.length, 1);
});
test("database unique-index fallback rejects a duplicate Pending request safely", async () => {
  const s = await login();
  await move(s);
  db.forcePendingDuplicate = true;
  assert.equal((await submit(s)).data.code, "ADJUSTMENT_PENDING");
  assert.equal(db.adjustments.length, 0);
  assert.equal(db.stocks[0].quantity, "100.000");
});
test("approval applies one exact decrement, linked history and low-stock event atomically", async () => {
  const { id } = await setup(),
    admin = await login("admin"),
    r = await review(admin, id);
  assert.equal(r.response.status, 200);
  assert.equal(r.data.request.status, "APPROVED");
  assert.equal(r.data.request.appliedTransactionId, "TXN-000002");
  assert.equal(db.stocks[0].quantity, "40.000");
  assert.equal(db.stocks[0].version, 2);
  assert.equal(db.history.length, 2);
  assert.equal(db.outbox.length, 1);
  assert.equal(db.adjustmentOps.length, 2);
  const txn = (await request("/transactions", admin)).data.transactions[0];
  assert.equal(txn.type, "ADJUSTMENT");
  assert.equal(txn.quantity, 60);
  assert.equal(txn.adjustmentDirection, "DECREASE");
  assert.equal(txn.referenceRequestId, id);
  assert.equal(txn.performedBy, "admin");
});
test("an increase uses a positive adjustment quantity and INCREASE direction", async () => {
  const { id } = await setup({ physicalQuantity: 120 }),
    admin = await login("admin");
  assert.equal((await review(admin, id)).response.status, 200);
  assert.equal(db.stocks[0].quantity, "120.000");
  const txn = (await request("/transactions", admin)).data.transactions[0];
  assert.equal(txn.quantity, 20);
  assert.equal(txn.adjustmentDirection, "INCREASE");
  assert.equal(db.outbox.length, 0);
});
test("physical zero is valid and retains a zero stock record after approval", async () => {
  const { id } = await setup({ physicalQuantity: 0 });
  assert.equal((await review(await login("admin"), id)).response.status, 200);
  assert.equal(db.stocks[0].quantity, "0.000");
  assert.equal(db.history[1].quantity, "100.000");
});
test("rejection requires a reason and leaves stock/history/outbox unchanged", async () => {
  const { id } = await setup(),
    admin = await login("admin");
  assert.equal(
    (await review(admin, id, { status: "REJECTED" })).response.status,
    400,
  );
  assert.equal(
    (
      await review(admin, id, {
        status: "REJECTED",
        rejectionReason: "x".repeat(501),
      })
    ).response.status,
    400,
  );
  const r = await review(admin, id, {
    status: "REJECTED",
    rejectionReason: " Please recount ",
  });
  assert.equal(r.data.request.rejectionReason, "Please recount");
  assert.equal(db.stocks[0].quantity, "100.000");
  assert.equal(db.history.length, 1);
  assert.equal(db.outbox.length, 0);
});
test("changed stock blocks approval but Admin can reject the stale request", async () => {
  const { store, id } = await setup();
  await move(store, { type: "STOCK_OUT", quantity: 1 });
  const admin = await login("admin"),
    get = await request(`/stock-adjustments/${id}`, admin);
  assert.equal(get.data.request.review.canApprove, false);
  assert.equal(get.data.request.review.currentQuantity, 99);
  assert.equal((await review(admin, id)).data.code, "ADJUSTMENT_STOCK_CHANGED");
  assert.equal(
    (
      await review(admin, id, {
        status: "REJECTED",
        rejectionReason: "Stock moved; recount",
      })
    ).response.status,
    200,
  );
  assert.equal(db.stocks[0].quantity, "99.000");
  assert.equal(db.history.length, 2);
});
test("an out/in round trip to the same quantity still invalidates the saved count", async () => {
  const { store, id } = await setup();
  await move(store, { type: "STOCK_OUT", quantity: 1 });
  await move(store, { quantity: 1 });
  assert.equal(db.stocks[0].quantity, "100.000");
  assert.equal(
    (await review(await login("admin"), id)).data.code,
    "ADJUSTMENT_STOCK_CHANGED",
  );
  assert.equal(db.adjustments[0].status, "PENDING");
});
test("changing the material unit blocks approval but does not block rejection", async () => {
  const { id } = await setup();
  db.material.unit = "kg";
  const admin = await login("admin");
  assert.equal((await review(admin, id)).data.code, "ADJUSTMENT_UNIT_CHANGED");
  assert.equal(
    (
      await review(admin, id, {
        status: "REJECTED",
        rejectionReason: "Wrong unit; recount",
      })
    ).response.status,
    200,
  );
});
test("inactive locations cannot be adjusted but their requests remain rejectable by Admin", async () => {
  const { id } = await setup();
  db.locationActive = 0;
  const admin = await login("admin");
  assert.equal(
    (await review(admin, id)).data.code,
    "ADJUSTMENT_LOCATION_INACTIVE",
  );
  assert.equal(
    (
      await review(admin, id, {
        status: "REJECTED",
        rejectionReason: "Location inactive",
      })
    ).response.status,
    200,
  );
});
test("only a fresh request version can be reviewed", async () => {
  const { id } = await setup();
  assert.equal(
    (await review(await login("admin"), id, { version: 2 })).data.code,
    "ADJUSTMENT_CHANGED",
  );
  assert.equal(db.adjustments[0].status, "PENDING");
});
test("one request cannot receive a second decision with a new operation ID", async () => {
  const { id } = await setup(),
    admin = await login("admin");
  await review(admin, id);
  assert.equal(
    (await review(admin, id)).data.code,
    "ADJUSTMENT_ALREADY_REVIEWED",
  );
  assert.equal(db.history.length, 2);
  assert.equal(db.stocks[0].version, 2);
});
test("same create UUID replays without another request; different details conflict", async () => {
  const { store, id, body } = await setup();
  const retry = await submit(store, body);
  assert.equal(retry.data.replayed, true);
  assert.equal(retry.data.request.id, id);
  assert.equal(db.adjustments.length, 1);
  assert.equal(
    (await submit(store, { ...body, physicalQuantity: 30 })).data.code,
    "ADJUSTMENT_ID_CONFLICT",
  );
});
test("create replay after approval returns current final state even though stock has changed", async () => {
  const { store, id, body } = await setup();
  await review(await login("admin"), id);
  const r = await submit(store, body);
  assert.equal(r.data.request.status, "APPROVED");
  assert.equal(r.data.replayed, true);
  assert.equal(db.stocks[0].quantity, "40.000");
});
test("same review UUID replays the original approval exactly once", async () => {
  const { id } = await setup(),
    admin = await login("admin"),
    op = { requestId: randomUUID() };
  await review(admin, id, op);
  assert.equal((await review(admin, id, op)).data.replayed, true);
  assert.equal(db.history.length, 2);
  assert.equal(db.outbox.length, 1);
  assert.equal(
    (
      await review(admin, id, {
        ...op,
        status: "REJECTED",
        rejectionReason: "changed",
      })
    ).data.code,
    "ADJUSTMENT_ID_CONFLICT",
  );
});
test("Admin permission is rechecked inside the transaction", async () => {
  const { id } = await setup(),
    admin = await login("admin");
  db.demoteActor = true;
  assert.equal((await review(admin, id)).response.status, 403);
  assert.equal(db.history.length, 1);
  assert.equal(db.adjustments[0].status, "PENDING");
});
test("Store reassignment is rechecked before accepting a count", async () => {
  const s = await login();
  await move(s);
  db.revoke = true;
  assert.equal((await submit(s)).response.status, 403);
  assert.equal(db.adjustments.length, 0);
});
test("submit and review require CSRF plus trusted Origin", async () => {
  const { store, id } = await setup(),
    admin = await login("admin");
  for (const s of [
    { cookie: store.cookie },
    { ...store, requestOrigin: "https://evil.test" },
  ])
    assert.equal((await submit(s)).response.status, 403);
  for (const s of [
    { cookie: admin.cookie },
    { ...admin, requestOrigin: "https://evil.test" },
  ])
    assert.equal((await review(s, id)).response.status, 403);
});
test("concurrent Store submissions produce one Pending request", async () => {
  const a = await login(),
    b = await login("store2");
  await move(a);
  const results = await Promise.all([submit(a), submit(b)]);
  assert.deepEqual(results.map((r) => r.response.status).sort(), [201, 409]);
  assert.equal(db.adjustments.length, 1);
});
test("two Admin decisions produce one final review and at most one adjustment movement", async () => {
  const { id } = await setup(),
    a = await login("admin"),
    b = await login("admin2"),
    results = await Promise.all([
      review(a, id),
      review(b, id, { status: "REJECTED", rejectionReason: "Recount" }),
    ]);
  assert.deepEqual(results.map((r) => r.response.status).sort(), [200, 409]);
  assert.equal(db.adjustments[0].version, 2);
  assert.equal(
    db.history.length,
    db.adjustments[0].status === "APPROVED" ? 2 : 1,
  );
  assert.equal(db.adjustmentOps.length, 2);
});
test("concurrent retries of one approval never duplicate its movement", async () => {
  const { id } = await setup(),
    a = await login("admin"),
    op = { requestId: randomUUID() },
    r = await Promise.all([review(a, id, op), review(a, id, op)]);
  assert.deepEqual(
    r.map((r) => r.response.status),
    [200, 200],
  );
  assert.equal(db.history.length, 2);
  assert.equal(db.stocks[0].version, 2);
});
for (const stage of [
  "UPDATE warehouse_stock",
  "INSERT INTO stock_transactions",
  "INSERT INTO stock_alert_outbox",
  "UPDATE stock_adjustment_requests",
  "INSERT INTO stock_adjustment_operations",
])
  test(`${stage} failure rolls back approved stock/status/history/outbox together`, async () => {
    const { id } = await setup(),
      admin = await login("admin");
    db.failAt = stage;
    assert.equal((await review(admin, id)).response.status, 503);
    assert.equal(db.stocks[0].quantity, "100.000");
    assert.equal(db.stocks[0].version, 1);
    assert.equal(db.history.length, 1);
    assert.equal(db.outbox.length, 0);
    assert.equal(db.adjustments[0].status, "PENDING");
    assert.equal(db.adjustments[0].applied_transaction_id, null);
    assert.equal(db.adjustmentOps.length, 1);
  });
test("lost approval COMMIT reply is recovered by same UUID without another decrement", async () => {
  const { id } = await setup(),
    admin = await login("admin"),
    op = { requestId: randomUUID() };
  db.commitLost = true;
  assert.equal((await review(admin, id, op)).response.status, 503);
  assert.equal(db.stocks[0].quantity, "40.000");
  assert.equal((await review(admin, id, op)).data.replayed, true);
  assert.equal(db.history.length, 2);
  assert.equal(db.outbox.length, 1);
});
test("failed creation operation record leaves no Pending request", async () => {
  const s = await login();
  await move(s);
  db.failAt = "INSERT INTO stock_adjustment_operations";
  assert.equal((await submit(s)).response.status, 503);
  assert.equal(db.adjustments.length, 0);
  assert.equal(db.adjustmentOps.length, 0);
});
test("a rejected request releases the unique Pending slot for a fresh count", async () => {
  const { store, id } = await setup();
  await review(await login("admin"), id, {
    status: "REJECTED",
    rejectionReason: "Recount",
  });
  assert.equal(
    (await submit(store, form({ physicalQuantity: 90 }))).response.status,
    201,
  );
  assert.equal(db.adjustments.length, 2);
});
test("three-decimal adjustments avoid floating point drift", async () => {
  const s = await login();
  await move(s, { quantity: 0.3 });
  const r = await submit(
    s,
    form({ systemQuantity: 0.3, physicalQuantity: 0.1 }),
  );
  assert.equal(r.data.request.difference, -0.2);
  await review(await login("admin"), r.data.request.id);
  assert.equal(db.stocks[0].quantity, "0.100");
  assert.equal(db.history[1].quantity, "0.200");
});
test("low-stock episodes deduplicate and rearm across normal movements and adjustments", async () => {
  const { store, id } = await setup();
  await review(await login("admin"), id);
  assert.equal(db.outbox.length, 1);
  await move(store, { type: "STOCK_OUT", quantity: 1 });
  assert.equal(db.outbox.length, 1);
  await move(store, { quantity: 20 });
  assert.equal(db.stocks[0].low_alert_open, 0);
  await move(store, { type: "STOCK_OUT", quantity: 20 });
  assert.equal(db.outbox.length, 2);
});
test("snapshot/master name edits do not change a saved count or unit", async () => {
  const { id } = await setup({ physicalQuantity: 45 });
  db.material.name = "Renamed Fabric";
  db.material.minimum_stock = "46.000";
  const r = await review(await login("admin"), id);
  assert.equal(r.data.request.materialName, "Cotton Fabric");
  assert.equal(db.history[1].material_name, "Renamed Fabric");
  assert.equal(db.outbox.length, 1);
});
test("list filtering/pagination and injection-looking reasons remain scoped/bound", async () => {
  const { store, id } = await setup();
  await review(await login("admin"), id, {
    status: "REJECTED",
    rejectionReason: "Recount",
  });
  const reason = "audit'); DROP TABLE users; --";
  await submit(store, form({ reason }));
  const admin = await login("admin"),
    page = (await request("/stock-adjustments?limit=1", admin)).data;
  assert.equal(page.requests.length, 1);
  assert.equal(page.hasMore, true);
  assert.equal(
    (
      await request(
        `/stock-adjustments?beforeId=${page.nextBeforeId}&limit=1`,
        admin,
      )
    ).data.requests.length,
    1,
  );
  assert.equal(
    (
      await request(
        `/stock-adjustments?status=PENDING&fromDate=${today()}&toDate=${today()}&search=cotton`,
        admin,
      )
    ).data.requests.length,
    1,
  );
  assert.equal(
    (await request("/stock-adjustments?search=%25", admin)).data.requests
      .length,
    0,
  );
  const insert = db.calls
    .filter((c) => c.q.startsWith("INSERT INTO stock_adjustment_requests"))
    .at(-1);
  assert.equal(insert.values[10], reason);
  assert.ok(!insert.q.includes(reason));
});
test("malformed IDs and filters cannot reach arbitrary SQL", async () => {
  const admin = await login("admin");
  for (const q of [
    "limit=0",
    "limit=501",
    "beforeId=-1",
    "status=BAD",
    "fromDate=2026-02-30",
    "fromDate=2026-01-02&toDate=2026-01-01",
  ])
    assert.equal(
      (await request("/stock-adjustments?" + q, admin)).response.status,
      400,
    );
  assert.equal(
    (await request("/stock-adjustments/ADJ-000000", admin)).response.status,
    400,
  );
});
test("a database outage does not leak private query details", async () => {
  const s = await login("admin");
  db.fail = true;
  const r = await request("/stock-adjustments", s);
  assert.equal(r.response.status, 503);
  assert.doesNotMatch(JSON.stringify(r.data), /secret|credentials|SELECT/);
});
