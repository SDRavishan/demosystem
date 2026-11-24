import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_stock_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createApp } = await import("../src/app.js");
const { pool } = await import("../src/db.js");
const { today, thousandths, decimal, stockStatus } =
  await import("../src/stock-values.js");
const origin = "http://localhost:5173",
  password = "Stock test long password";
const config = {
  origin,
  production: false,
  cookieName: "sumithra_sid",
  trustProxyHops: 0,
};

// This transactional mock serializes operations. Real MySQL locking must also
// be verified with the two-client scenario in README before deployment.
class Database {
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
const db = new Database();
let server, base, hash;
before(async () => {
  hash = await bcrypt.hash(password, 4);
  server = createApp(db, config).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  await pool.end();
});
beforeEach(() => {
  db.reset();
  db.users = [
    ["admin", "ADMIN", "LOC-002"],
    ["store", "STORE_MANAGER", "LOC-001"],
    ["store2", "STORE_MANAGER", "LOC-001"],
    ["other", "STORE_MANAGER", "LOC-002"],
    ["production", "PRODUCTION_MANAGER", "LOC-001"],
  ].map(([username, role, assigned_location], i) => ({
    id: username,
    username,
    role,
    assigned_location,
    full_name: username,
    user_number: i + 1,
    is_active: 1,
    password_hash: hash,
    location_active: 1,
  }));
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
const movement = (overrides = {}) => ({
  requestId: randomUUID(),
  type: "STOCK_IN",
  materialCode: "M001",
  locationCode: "LOC-001",
  quantity: 20,
  date: today(),
  notes: "",
  ...overrides,
});
const save = (session, body) =>
  request("/stock/movements", { ...session, method: "POST", body });
async function opening(session, quantity = 20) {
  const r = await save(session, movement({ quantity }));
  assert.equal(r.response.status, 201);
  return r;
}

test("stock and history start empty without demo balances", async () => {
  const s = await login();
  assert.deepEqual((await request("/stock", s)).data.stock, []);
  assert.deepEqual((await request("/transactions", s)).data.transactions, []);
});
test("anonymous callers cannot read stock/history or post movements", async () => {
  for (const [path, method] of [
    ["/stock", "GET"],
    ["/transactions", "GET"],
    ["/stock/movements", "POST"],
  ])
    assert.equal(
      (
        await request(path, {
          method,
          body: method === "POST" ? movement() : undefined,
        })
      ).response.status,
      401,
    );
});
test("receipt atomically creates balance and TXN history", async () => {
  const s = await login(),
    r = await opening(s);
  assert.equal(r.data.transaction.id, "TXN-000001");
  assert.equal(r.data.previousQuantity, 0);
  assert.equal(r.data.newQuantity, 20);
  assert.equal(db.stocks[0].quantity, "20.000");
  assert.equal(db.stocks[0].version, 1);
  assert.equal(db.operations.length, 1);
  const stock = (await request("/stock", s)).data.stock[0];
  assert.equal(stock.stockStatus, "Normal");
  assert.equal(stock.minimumStockLevel, 10);
});
test("stock-out may cross minimum but cannot exceed available quantity", async () => {
  const s = await login();
  await opening(s);
  const r = await save(s, movement({ type: "STOCK_OUT", quantity: 15 }));
  assert.equal(r.response.status, 201);
  assert.equal(r.data.newQuantity, 5);
  const denied = await save(s, movement({ type: "STOCK_OUT", quantity: 6 }));
  assert.equal(denied.response.status, 409);
  assert.equal(denied.data.code, "INSUFFICIENT_STOCK");
  assert.equal(db.stocks[0].quantity, "5.000");
  assert.equal(db.history.length, 2);
});
test("minimum equality is Warning, below is Low, above is Normal", async () => {
  const s = await login();
  await opening(s);
  await save(s, movement({ type: "STOCK_OUT", quantity: 10 }));
  assert.equal(
    (await request("/stock", s)).data.stock[0].stockStatus,
    "Warning",
  );
  assert.equal(db.outbox.length, 0);
  await save(s, movement({ type: "STOCK_OUT", quantity: 1 }));
  assert.equal(
    (await request("/stock", s)).data.stock[0].stockStatus,
    "Low Stock",
  );
  await save(s, movement({ quantity: 2 }));
  assert.equal(
    (await request("/stock", s)).data.stock[0].stockStatus,
    "Normal",
  );
});
test("three-decimal arithmetic avoids floating point drift", async () => {
  const s = await login();
  await opening(s, 0.3);
  const r = await save(s, movement({ type: "STOCK_OUT", quantity: 0.2 }));
  assert.equal(r.data.newQuantity, 0.1);
  assert.equal(db.stocks[0].quantity, "0.100");
  assert.equal(thousandths("999999999.999"), 999999999999);
  assert.equal(decimal(100), "0.100");
  assert.equal(stockStatus(100, 100), "Warning");
});
test("issuing all stock retains zero balance and history", async () => {
  const s = await login();
  await opening(s);
  await save(s, movement({ type: "STOCK_OUT", quantity: 20 }));
  assert.equal(db.stocks[0].quantity, "0.000");
  assert.equal(db.history.length, 2);
});
test("invalid quantities/dates and spoofed fields are rejected", async () => {
  const s = await login();
  for (const f of [
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 0.0001 },
    { quantity: 1000000000 },
    { quantity: "1" },
    { date: "2026-02-30" },
    { date: "9999-12-31" },
    { notes: "x".repeat(201) },
    { materialCode: "' OR 1=1" },
    { type: "ADJUSTMENT" },
    { requestId: "invalid" },
    { performedBy: "admin" },
    { unit: "kg" },
    { materialName: "forged" },
  ])
    assert.equal(
      (await save(s, movement(f))).response.status,
      400,
      JSON.stringify(f),
    );
  assert.equal(db.history.length, 0);
});
test("unknown material cannot create a stock row", async () => {
  const r = await save(await login(), movement({ materialCode: "M999" }));
  assert.equal(r.response.status, 400);
  assert.equal(db.stocks.length, 0);
});
test("stock-out before receipt rolls back provisional zero row", async () => {
  assert.equal(
    (await save(await login(), movement({ type: "STOCK_OUT", quantity: 1 })))
      .response.status,
    409,
  );
  assert.equal(db.stocks.length, 0);
});
test("Admin and Production cannot use stock movement endpoint", async () => {
  for (const u of ["admin", "production"])
    assert.equal((await save(await login(u), movement())).response.status, 403);
});
test("Store cannot post/filter other location; Production cannot read history", async () => {
  const s = await login();
  assert.equal(
    (await save(s, movement({ locationCode: "LOC-002" }))).response.status,
    403,
  );
  for (const path of [
    "/stock?location=LOC-002",
    "/transactions?location=LOC-002",
  ])
    assert.equal((await request(path, s)).response.status, 403);
  assert.equal(
    (await request("/transactions", await login("production"))).response.status,
    403,
  );
});
test("server scopes reads without client filters", async () => {
  const s = await login();
  await opening(s);
  await save(
    await login("other"),
    movement({ locationCode: "LOC-002", quantity: 30 }),
  );
  for (const u of ["store", "production"])
    assert.deepEqual(
      (await request("/stock", await login(u))).data.stock.map(
        (r) => r.locationCode,
      ),
      ["LOC-001"],
    );
  assert.equal(
    (await request("/stock", await login("admin"))).data.stock.length,
    2,
  );
  assert.equal((await request("/transactions", s)).data.transactions.length, 1);
});
test("assigned location rechecked under writer lock", async () => {
  const s = await login();
  db.revoke = true;
  assert.equal((await save(s, movement())).response.status, 403);
  assert.equal(db.history.length, 0);
});
test("inactive location blocks movements", async () => {
  const s = await login();
  db.locationActive = 0;
  assert.equal((await save(s, movement())).response.status, 403);
  assert.equal(db.stocks.length, 0);
});
test("CSRF and trusted Origin required", async () => {
  const s = await login();
  assert.equal(
    (await save({ cookie: s.cookie }, movement())).response.status,
    403,
  );
  assert.equal(
    (await save({ ...s, requestOrigin: "https://evil.test" }, movement()))
      .response.status,
    403,
  );
});
test("identical retry returns original result without duplicate mutation", async () => {
  const s = await login(),
    body = movement({ quantity: 5 }),
    first = await save(s, body),
    again = await save(s, body);
  assert.equal(again.response.status, 200);
  assert.equal(again.data.replayed, true);
  assert.equal(again.data.transaction.id, first.data.transaction.id);
  assert.equal(db.history.length, 1);
  assert.equal(db.outbox.length, 1);
  assert.equal(db.operations.length, 1);
  assert.equal(db.stocks[0].quantity, "5.000");
});
test("same ID with changed details returns conflict", async () => {
  const s = await login(),
    body = movement();
  await save(s, body);
  const r = await save(s, { ...body, quantity: 3 });
  assert.equal(r.response.status, 409);
  assert.equal(r.data.code, "IDEMPOTENCY_CONFLICT");
  assert.equal(db.history.length, 1);
});
test("request IDs are scoped to their actor", async () => {
  const b = movement();
  await save(await login(), b);
  assert.equal((await save(await login("store2"), b)).response.status, 201);
  assert.equal(db.stocks[0].quantity, "40.000");
});
test("replay after later movement preserves original result without reverting stock", async () => {
  const s = await login(),
    b = movement();
  await save(s, b);
  await save(s, movement({ quantity: 5 }));
  assert.equal((await save(s, b)).data.newQuantity, 20);
  assert.equal(db.stocks[0].quantity, "25.000");
});
test("competing issues cannot overspend serialized stock", async () => {
  const a = await login(),
    b = await login("store2");
  await opening(a, 10);
  const r = await Promise.all([
    save(a, movement({ type: "STOCK_OUT", quantity: 8 })),
    save(b, movement({ type: "STOCK_OUT", quantity: 8 })),
  ]);
  assert.deepEqual(r.map((x) => x.response.status).sort(), [201, 409]);
  assert.equal(db.stocks[0].quantity, "2.000");
  assert.equal(db.history.length, 2);
});
test("simultaneous retry commits only once", async () => {
  const s = await login(),
    b = movement(),
    r = await Promise.all([save(s, b), save(s, b)]);
  assert.deepEqual(r.map((x) => x.response.status).sort(), [200, 201]);
  assert.equal(db.history.length, 1);
});
for (const stage of [
  "stock_transactions",
  "stock_alert_outbox",
  "stock_operations",
])
  test(`${stage} failure rolls back stock/history/alerts/idempotency together`, async () => {
    const s = await login();
    db.failAt = `INSERT INTO ${stage}`;
    assert.equal(
      (await save(s, movement({ quantity: 5 }))).response.status,
      503,
    );
    for (const name of ["stocks", "history", "operations", "outbox"])
      assert.equal(db[name].length, 0, name);
  });
test("lost COMMIT reply requires same-ID recovery and never blind replay", async () => {
  const s = await login(),
    b = movement({ quantity: 5 });
  db.commitLost = true;
  assert.equal((await save(s, b)).response.status, 503);
  assert.equal(db.history.length, 1);
  const r = await save(s, b);
  assert.equal(r.response.status, 200);
  assert.equal(r.data.replayed, true);
  assert.equal(db.stocks[0].quantity, "5.000");
});
test("pre-commit deadlock retries once without duplicates", async () => {
  const s = await login();
  db.deadlock = true;
  assert.equal((await save(s, movement())).response.status, 201);
  assert.equal(db.history.length, 1);
});
test("low episodes deduplicate until recovery at minimum", async () => {
  const s = await login();
  await opening(s, 5);
  assert.equal(db.outbox.length, 1);
  await save(s, movement({ type: "STOCK_OUT", quantity: 1 }));
  await save(s, movement({ quantity: 1 }));
  assert.equal(db.outbox.length, 1);
  await save(s, movement({ quantity: 5 }));
  assert.equal(db.stocks[0].low_alert_open, 0);
  await save(s, movement({ type: "STOCK_OUT", quantity: 1 }));
  assert.equal(db.outbox.length, 2);
});
test("master metadata updates stock display while history keeps snapshots", async () => {
  const s = await login();
  await opening(s);
  db.material.name = "Renamed";
  db.material.minimum_stock = "25.000";
  const row = (await request("/stock", s)).data.stock[0];
  assert.equal(row.materialName, "Renamed");
  assert.equal(row.stockStatus, "Low Stock");
  assert.equal(
    (await request("/transactions", s)).data.transactions[0].materialName,
    "Cotton",
  );
});
test("quantity overflow and version exhaustion reject before history", async () => {
  const s = await login();
  await opening(s, 999999999.999);
  assert.equal(
    (await save(s, movement({ quantity: 0.001 }))).data.code,
    "STOCK_LIMIT",
  );
  db.stocks[0].version = 4294967295;
  assert.equal(
    (await save(s, movement({ type: "STOCK_OUT", quantity: 1 }))).data.code,
    "STOCK_VERSION_LIMIT",
  );
  assert.equal(db.history.length, 1);
});
test("history cursor and inclusive dates/type filters work with backdated transactions", async () => {
  const s = await login();
  await opening(s);
  await save(
    s,
    movement({ type: "STOCK_OUT", quantity: 1, date: "2020-01-02" }),
  );
  await save(s, movement({ quantity: 3 }));
  const a = (await request("/transactions?limit=2", s)).data;
  assert.deepEqual(
    a.transactions.map((t) => t.sequence),
    [3, 2],
  );
  assert.equal(a.nextBeforeId, 2);
  const b = (
    await request(`/transactions?limit=2&beforeId=${a.nextBeforeId}`, s)
  ).data;
  assert.deepEqual(
    b.transactions.map((t) => t.sequence),
    [1],
  );
  assert.equal(b.hasMore, false);
  assert.equal(
    (
      await request(
        "/transactions?fromDate=2020-01-01&toDate=2020-12-31&type=STOCK_OUT",
        s,
      )
    ).data.transactions.length,
    1,
  );
});
test("bad history filters rejected", async () => {
  const s = await login();
  for (const q of [
    "limit=0",
    "limit=501",
    "limit=1%3BDROP",
    "beforeId=-1",
    "type=BAD",
    "fromDate=2026-02-30",
    "fromDate=2026-01-02&toDate=2026-01-01",
    "location=%27%20OR%201%3D1",
  ])
    assert.equal(
      (await request("/transactions?" + q, s)).response.status,
      400,
      q,
    );
});
test("SQL-looking notes are bound values", async () => {
  const s = await login(),
    notes = "test'); DROP TABLE users; --";
  assert.equal((await save(s, movement({ notes }))).response.status, 201);
  const c = db.calls.find((c) =>
    c.q.startsWith("INSERT INTO stock_transactions"),
  );
  assert.equal(c.values.at(-1), notes);
  assert.ok(!c.q.includes(notes));
  assert.ok(db.users.length);
});
test("DB outage errors hide private queries", async () => {
  const s = await login();
  db.fail = true;
  const r = await request("/stock", s);
  assert.equal(r.response.status, 503);
  assert.doesNotMatch(JSON.stringify(r.data), /secret|credentials|SELECT/);
});
