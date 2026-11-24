import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_requests_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createApp } = await import("../src/app.js");
const { pool } = await import("../src/db.js");
const { today } = await import("../src/stock-values.js");
const origin = "http://localhost:5173",
  password = "Material request test password";
const config = {
  origin,
  production: false,
  cookieName: "sumithra_sid",
  trustProxyHops: 0,
};

// Transactional application test double. Its mutex models serialization, not
// real MySQL isolation. Run the two-browser test in README against MySQL too.
class Database {
  constructor() {
    this.wait = Promise.resolve();
    this.reset();
  }
  reset() {
    this.users = [];
    this.sessions = new Map();
    this.requests = [];
    this.operations = [];
    this.calls = [];
    this.nextId = 1;
    this.failAt = "";
    this.fail = false;
    this.commitLost = false;
    this.deadlock = false;
    this.revoke = false;
    this.locationActive = 1;
    this.material = { code: "M001", name: "Cotton Fabric", unit: "m" };
    this.stock = [{ quantity: "100.000" }];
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
          requests: this.requests,
          operations: this.operations,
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
        [
          {
            code: values[0],
            name: values[0] + " location",
            is_active: this.locationActive,
          },
        ],
      ];
    if (q.startsWith("SELECT operation_hash, kind, material_request_id"))
      return [
        this.operations.filter(
          (o) => o.actor_id === values[0] && o.request_key === values[1],
        ),
      ];
    if (q.startsWith("SELECT code, name, unit FROM materials"))
      return [
        this.material?.code === values[0]
          ? [structuredClone(this.material)]
          : [],
      ];
    if (q.startsWith("INSERT INTO material_requests")) {
      const [
          requested_by,
          requested_by_name,
          location_code,
          location_name,
          material_code,
          material_name,
          quantity,
          unit,
          required_date,
          reason,
          submitted_date,
        ] = values,
        id = this.nextId++;
      this.requests.push({
        id,
        requested_by,
        requested_by_name,
        location_code,
        location_name,
        material_code,
        material_name,
        quantity,
        unit,
        required_date,
        required_day: required_date,
        reason,
        submitted_date,
        submitted_day: submitted_date,
        status: "PENDING",
        created_at: new Date().toISOString(),
        version: 1,
        reviewed_by: null,
        reviewed_by_name: null,
        reviewed_at: null,
      });
      return [{ affectedRows: 1, insertId: id }];
    }
    if (q.startsWith("INSERT INTO material_request_operations")) {
      const [actor_id, request_key, operation_hash, kind, material_request_id] =
        values;
      assert.ok(
        !this.operations.some(
          (o) => o.actor_id === actor_id && o.request_key === request_key,
        ),
      );
      this.operations.push({
        actor_id,
        request_key,
        operation_hash,
        kind,
        material_request_id,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT id, status, version FROM material_requests"))
      return [
        structuredClone(
          this.requests.filter(
            (r) => r.id === values[0] && r.location_code === values[1],
          ),
        ),
      ];
    if (q.startsWith("UPDATE material_requests SET status")) {
      const [status, reviewed_by, reviewed_by_name, id, version] = values,
        r = this.requests.find(
          (r) => r.id === id && r.status === "PENDING" && r.version === version,
        );
      if (!r) return [{ affectedRows: 0 }];
      Object.assign(r, {
        status,
        reviewed_by,
        reviewed_by_name,
        reviewed_at: new Date().toISOString(),
        version: version + 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT r.*, DATE_FORMAT")) {
      assert.ok(q.includes("viewer.assigned_location = r.location_code"));
      assert.ok(q.includes("r.requested_by = viewer.id"));
      const user = this.users.find((u) => u.id === values[0]);
      let index = 1;
      let rows = this.requests.filter(
        (r) =>
          user?.is_active &&
          (user.role === "ADMIN" ||
            (this.locationActive &&
              user.assigned_location === r.location_code &&
              (user.role === "STORE_MANAGER" ||
                (user.role === "PRODUCTION_MANAGER" &&
                  r.requested_by === user.id)))),
      );
      for (const [condition, predicate] of [
        ["AND r.status = ?", (r, v) => r.status === v],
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
      return [structuredClone(limit ? rows.slice(0, Number(limit[1])) : rows)];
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
    ["production", "PRODUCTION_MANAGER", "LOC-001"],
    ["production2", "PRODUCTION_MANAGER", "LOC-001"],
    ["otherproduction", "PRODUCTION_MANAGER", "LOC-002"],
    ["store", "STORE_MANAGER", "LOC-001"],
    ["store2", "STORE_MANAGER", "LOC-001"],
    ["otherstore", "STORE_MANAGER", "LOC-002"],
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
async function login(username = "production") {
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
const form = (overrides = {}) => ({
  requestId: randomUUID(),
  locationCode: "LOC-001",
  materialCode: "M001",
  quantity: 12.5,
  requiredDate: today(),
  reason: "School uniform production",
  ...overrides,
});
const submit = (s, body = form()) =>
  request("/material-requests", { ...s, method: "POST", body });
const review = (s, id, overrides = {}) =>
  request(`/material-requests/${id}/status`, {
    ...s,
    method: "PUT",
    body: {
      requestId: randomUUID(),
      locationCode: "LOC-001",
      status: "APPROVED",
      version: 1,
      ...overrides,
    },
  });
async function created() {
  const s = await login(),
    r = await submit(s);
  assert.equal(r.response.status, 201);
  return { s, id: r.data.request.id, request: r.data.request };
}

test("empty database returns no browser/demo requests", async () => {
  assert.deepEqual(
    (await request("/material-requests", await login())).data.requests,
    [],
  );
});
test("anonymous users cannot list/create/detail/review requests", async () => {
  for (const [path, method] of [
    ["/material-requests", "GET"],
    ["/material-requests/REQ-000001", "GET"],
    ["/material-requests", "POST"],
    ["/material-requests/REQ-000001/status", "PUT"],
  ])
    assert.equal(
      (await request(path, { method, body: method === "GET" ? undefined : {} }))
        .response.status,
      401,
    );
});
test("Production creates persistent REQ number with server-derived identity/material/unit/location", async () => {
  const { s, request: r } = await created();
  assert.equal(r.id, "REQ-000001");
  assert.equal(r.status, "PENDING");
  assert.equal(r.version, 1);
  assert.equal(r.requestedBy, "production");
  assert.equal(r.requestedByName, "production name");
  assert.equal(r.unit, "m");
  assert.equal(r.materialName, "Cotton Fabric");
  assert.equal(db.requests[0].quantity, "12.500");
  assert.equal(db.operations.length, 1);
  assert.equal(
    (await request(`/material-requests/${r.id}`, s)).data.request.id,
    r.id,
  );
});
test("another Production Manager at the same location cannot see the owner request", async () => {
  const { id } = await created(),
    s = await login("production2");
  assert.deepEqual((await request("/material-requests", s)).data.requests, []);
  assert.equal(
    (await request(`/material-requests/${id}`, s)).response.status,
    404,
  );
});
test("same-location Store sees request and another-location Store cannot list/detail/review it", async () => {
  const { id } = await created(),
    store = await login("store"),
    other = await login("otherstore");
  assert.equal(
    (await request("/material-requests", store)).data.requests.length,
    1,
  );
  assert.equal(
    (await request(`/material-requests/${id}`, store)).response.status,
    200,
  );
  assert.deepEqual(
    (await request("/material-requests", other)).data.requests,
    [],
  );
  assert.equal(
    (await request(`/material-requests/${id}`, other)).response.status,
    404,
  );
  assert.equal(
    (await review(other, id, { locationCode: "LOC-002" })).response.status,
    404,
  );
});
test("Admin may read all locations but cannot submit or review on behalf of managers", async () => {
  const { id } = await created(),
    other = await login("otherproduction");
  await submit(other, form({ locationCode: "LOC-002" }));
  const admin = await login("admin");
  assert.equal(
    (await request("/material-requests", admin)).data.requests.length,
    2,
  );
  assert.equal((await submit(admin)).response.status, 403);
  assert.equal((await review(admin, id)).response.status, 403);
});
test("Store cannot submit; Production cannot review", async () => {
  const { s, id } = await created();
  assert.equal((await submit(await login("store"))).response.status, 403);
  assert.equal((await review(s, id)).response.status, 403);
});
test("forged location/identity/unit/name/status fields are rejected", async () => {
  const s = await login();
  assert.equal(
    (await submit(s, form({ locationCode: "LOC-002" }))).response.status,
    403,
  );
  for (const change of [
    { requestedBy: "admin" },
    { requestedByName: "forged" },
    { unit: "kg" },
    { materialName: "fake" },
    { status: "APPROVED" },
  ])
    assert.equal((await submit(s, form(change))).response.status, 400);
  assert.equal(db.requests.length, 0);
});
test("quantity/date/reason/code validation is enforced server-side", async () => {
  const s = await login();
  for (const change of [
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 0.0001 },
    { quantity: 1000000000 },
    { quantity: "12.5" },
    { requiredDate: "2026-02-30" },
    { requiredDate: "2000-01-01" },
    { reason: " " },
    { reason: "x".repeat(501) },
    { materialCode: "' OR 1=1" },
    { requestId: "bad" },
  ])
    assert.equal(
      (await submit(s, form(change))).response.status,
      400,
      JSON.stringify(change),
    );
  assert.equal(db.requests.length, 0);
});
test("a missing material cannot create a request or idempotency record", async () => {
  const r = await submit(await login(), form({ materialCode: "M999" }));
  assert.equal(r.data.code, "REQUEST_MATERIAL_NOT_FOUND");
  assert.equal(db.requests.length, 0);
  assert.equal(db.operations.length, 0);
});
test("same-day required date, three decimals and Unicode reasons are accepted", async () => {
  const r = await submit(
    await login(),
    form({ quantity: 0.001, reason: "පාසල් නිල ඇඳුම් — අවශ්‍ය රෙදි" }),
  );
  assert.equal(r.response.status, 201);
  assert.equal(r.data.request.quantity, 0.001);
  assert.equal(r.data.request.reason, "පාසල් නිල ඇඳුම් — අවශ්‍ය රෙදි");
});
test("current assigned location and active state are rechecked under actor lock", async () => {
  const s = await login();
  db.revoke = true;
  assert.equal((await submit(s)).response.status, 403);
  assert.equal(db.requests.length, 0);
});
test("inactive assigned location blocks submission", async () => {
  const s = await login();
  db.locationActive = 0;
  assert.equal((await submit(s)).response.status, 403);
  assert.equal(db.requests.length, 0);
});
test("request submit requires CSRF and trusted Origin", async () => {
  const s = await login();
  assert.equal((await submit({ cookie: s.cookie })).response.status, 403);
  assert.equal(
    (await submit({ ...s, requestOrigin: "https://evil.test" })).response
      .status,
    403,
  );
});
test("approve records reviewer/time/version and never deducts stock or creates a stock transaction", async () => {
  const { s, id } = await created(),
    store = await login("store"),
    r = await review(store, id);
  assert.equal(r.response.status, 200);
  assert.equal(r.data.request.status, "APPROVED");
  assert.equal(r.data.request.reviewedBy, "store");
  assert.equal(r.data.request.reviewedByName, "store name");
  assert.ok(r.data.request.reviewedAt);
  assert.equal(r.data.request.version, 2);
  assert.equal(
    (await request("/material-requests", s)).data.requests[0].status,
    "APPROVED",
  );
  assert.deepEqual(db.stock, [{ quantity: "100.000" }]);
  assert.ok(
    db.calls.every(
      (call) =>
        !/(warehouse_stock|stock_transactions|stock_alert_outbox)/.test(call.q),
    ),
  );
});
test("reject saves decision without a stock change", async () => {
  const { id } = await created(),
    r = await review(await login("store"), id, { status: "REJECTED" });
  assert.equal(r.response.status, 200);
  assert.equal(r.data.request.status, "REJECTED");
  assert.deepEqual(db.stock, [{ quantity: "100.000" }]);
});
test("a reviewed request cannot receive a second decision with a new operation ID", async () => {
  const { id } = await created(),
    s = await login("store");
  await review(s, id);
  const r = await review(s, id, { status: "REJECTED" });
  assert.equal(r.response.status, 409);
  assert.equal(r.data.code, "REQUEST_ALREADY_REVIEWED");
  assert.equal(db.requests[0].status, "APPROVED");
  assert.equal(db.operations.length, 2);
});
test("stale version cannot overwrite pending request metadata", async () => {
  const { id } = await created(),
    r = await review(await login("store"), id, { version: 2 });
  assert.equal(r.response.status, 409);
  assert.equal(r.data.code, "REQUEST_CHANGED");
  assert.equal(db.requests[0].status, "PENDING");
});
test("review rejects malformed IDs, status, version and extra identity fields", async () => {
  const { id } = await created(),
    s = await login("store");
  for (const change of [
    { status: "PENDING" },
    { status: "BAD" },
    { version: 0 },
    { version: "1" },
    { reviewedBy: "admin" },
  ])
    assert.equal((await review(s, id, change)).response.status, 400);
  assert.equal((await review(s, "REQ-000000")).response.status, 400);
  assert.equal((await review(s, "REQ-999999")).response.status, 404);
});
test("create replay is idempotent and a changed payload is a conflict", async () => {
  const s = await login(),
    b = form(),
    a = await submit(s, b),
    r = await submit(s, b);
  assert.equal(r.response.status, 200);
  assert.equal(r.data.replayed, true);
  assert.equal(r.data.request.id, a.data.request.id);
  assert.equal(db.requests.length, 1);
  assert.equal(db.operations.length, 1);
  assert.equal(
    (await submit(s, { ...b, quantity: 1 })).data.code,
    "REQUEST_ID_CONFLICT",
  );
});
test("same UUID for different Production accounts remains independent", async () => {
  const b = form();
  await submit(await login(), b);
  assert.equal(
    (await submit(await login("production2"), b)).response.status,
    201,
  );
  assert.equal(db.requests.length, 2);
});
test("review replay preserves original decision/reviewer/version without another write", async () => {
  const { id } = await created(),
    s = await login("store"),
    b = { requestId: randomUUID() };
  await review(s, id, b);
  const r = await review(s, id, b);
  assert.equal(r.data.replayed, true);
  assert.equal(r.data.request.version, 2);
  assert.equal(db.operations.length, 2);
  assert.equal(db.requests[0].reviewed_by, "store");
  assert.equal(
    (await review(s, id, { ...b, status: "REJECTED" })).data.code,
    "REQUEST_ID_CONFLICT",
  );
});
test("create replay returns current reviewed status instead of stale Pending snapshot", async () => {
  const s = await login(),
    b = form(),
    created = await submit(s, b);
  await review(await login("store"), created.data.request.id);
  const r = await submit(s, b);
  assert.equal(r.data.request.status, "APPROVED");
  assert.equal(r.data.replayed, true);
});
test("concurrent identical creates commit only one request", async () => {
  const s = await login(),
    b = form(),
    results = await Promise.all([submit(s, b), submit(s, b)]);
  assert.deepEqual(results.map((r) => r.response.status).sort(), [200, 201]);
  assert.equal(db.requests.length, 1);
});
test("competing Store decisions serialize to one final review", async () => {
  const { id } = await created(),
    a = await login("store"),
    b = await login("store2");
  const r = await Promise.all([
    review(a, id),
    review(b, id, { status: "REJECTED" }),
  ]);
  assert.deepEqual(r.map((r) => r.response.status).sort(), [200, 409]);
  assert.equal(db.requests[0].version, 2);
  assert.equal(db.operations.filter((o) => o.kind === "REVIEW").length, 1);
});
test("concurrent same-ID review retry is acknowledged once without another version increment", async () => {
  const { id } = await created(),
    s = await login("store"),
    b = { requestId: randomUUID() },
    r = await Promise.all([review(s, id, b), review(s, id, b)]);
  assert.deepEqual(
    r.map((r) => r.response.status),
    [200, 200],
  );
  assert.equal(db.requests[0].version, 2);
});
for (const stage of [
  "INSERT INTO material_requests",
  "INSERT INTO material_request_operations",
])
  test(`${stage} failure rolls back the entire submission`, async () => {
    const s = await login();
    db.failAt = stage;
    assert.equal((await submit(s)).response.status, 503);
    assert.equal(db.requests.length, 0);
    assert.equal(db.operations.length, 0);
  });
test("decision operation-record failure rolls back status, reviewer and version", async () => {
  const { id } = await created(),
    s = await login("store");
  db.failAt = "INSERT INTO material_request_operations";
  assert.equal((await review(s, id)).response.status, 503);
  assert.equal(db.requests[0].status, "PENDING");
  assert.equal(db.requests[0].reviewed_by, null);
  assert.equal(db.requests[0].version, 1);
  assert.equal(db.operations.length, 1);
});
test("lost create COMMIT reply recovers via the same UUID without another request", async () => {
  const s = await login(),
    b = form();
  db.commitLost = true;
  assert.equal((await submit(s, b)).response.status, 503);
  assert.equal(db.requests.length, 1);
  assert.equal((await submit(s, b)).data.replayed, true);
  assert.equal(db.requests.length, 1);
});
test("lost review COMMIT reply recovers original decision", async () => {
  const { id } = await created(),
    s = await login("store"),
    b = { requestId: randomUUID() };
  db.commitLost = true;
  assert.equal((await review(s, id, b)).response.status, 503);
  assert.equal(db.requests[0].status, "APPROVED");
  assert.equal((await review(s, id, b)).data.replayed, true);
  assert.equal(db.requests[0].version, 2);
});
test("pre-commit deadlock retry does not duplicate requests", async () => {
  const s = await login();
  db.deadlock = true;
  assert.equal((await submit(s)).response.status, 201);
  assert.equal(db.requests.length, 1);
});
test("request master-data snapshots survive later name/unit changes", async () => {
  const { s } = await created();
  db.material.name = "Renamed";
  db.material.unit = "kg";
  db.users.find((u) => u.id === "production").full_name = "New Name";
  const r = (await request("/material-requests", s)).data.requests[0];
  assert.equal(r.materialName, "Cotton Fabric");
  assert.equal(r.unit, "m");
  assert.equal(r.requestedByName, "production name");
});
test("list supports cursor/status/date and literal material search filters", async () => {
  const s = await login();
  const a = await submit(s);
  await submit(s, form({ reason: "Second" }));
  await submit(s, form({ reason: "Third" }));
  await review(await login("store"), a.data.request.id);
  const page = (await request("/material-requests?limit=2", s)).data;
  assert.deepEqual(
    page.requests.map((r) => r.sequence),
    [3, 2],
  );
  assert.equal(page.nextBeforeId, 2);
  assert.equal(
    (await request("/material-requests?limit=2&beforeId=2", s)).data.requests
      .length,
    1,
  );
  assert.equal(
    (
      await request(
        `/material-requests?status=APPROVED&fromDate=${today()}&toDate=${today()}&search=cotton`,
        s,
      )
    ).data.requests.length,
    1,
  );
  assert.equal(
    (await request("/material-requests?search=%25", s)).data.requests.length,
    0,
  );
});
test("malformed list filters are rejected", async () => {
  const s = await login();
  for (const q of [
    "limit=0",
    "limit=501",
    "beforeId=-1",
    "status=BAD",
    "fromDate=2026-02-30",
    "fromDate=2026-01-02&toDate=2026-01-01",
    "location=LOC-002",
  ])
    assert.equal(
      (await request("/material-requests?" + q, s)).response.status,
      400,
      q,
    );
});
test("SQL-looking request reasons are bound data, never SQL syntax", async () => {
  const s = await login(),
    reason = "need fabric'); DROP TABLE users; --";
  assert.equal((await submit(s, form({ reason }))).response.status, 201);
  const insert = db.calls.find((c) =>
    c.q.startsWith("INSERT INTO material_requests"),
  );
  assert.equal(insert.values[9], reason);
  assert.ok(!insert.q.includes(reason));
});
test("DB outages return generic errors without private query details", async () => {
  const s = await login();
  db.fail = true;
  const r = await request("/material-requests", s);
  assert.equal(r.response.status, 503);
  assert.doesNotMatch(JSON.stringify(r.data), /secret|credentials|SELECT/);
});

test("a committed creation can replay after its required date has passed", async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  try {
    const s = await login(),
      body = form(),
      first = await submit(s, body);
    assert.equal(first.response.status, 201);
    t.mock.timers.tick(2 * 24 * 60 * 60 * 1000);
    const replay = await submit(s, body);
    assert.equal(replay.response.status, 200);
    assert.equal(replay.data.replayed, true);
    assert.equal(replay.data.request.id, first.data.request.id);
    const lateNew = await submit(s, { ...body, requestId: randomUUID() });
    assert.equal(lateNew.data.code, "REQUIRED_DATE_PAST");
  } finally {
    t.mock.timers.reset();
  }
});
test("review also requires CSRF and a trusted Origin", async () => {
  const { id } = await created(),
    s = await login("store");
  assert.equal((await review({ cookie: s.cookie }, id)).response.status, 403);
  assert.equal(
    (await review({ ...s, requestOrigin: "https://evil.test" }, id)).response
      .status,
    403,
  );
  assert.equal(db.requests[0].status, "PENDING");
});
test("a reassigned Production account cannot read its old-location requests", async () => {
  const { s, id } = await created();
  db.users.find((user) => user.id === "production").assigned_location =
    "LOC-002";
  assert.deepEqual((await request("/material-requests", s)).data.requests, []);
  assert.equal(
    (await request(`/material-requests/${id}`, s)).response.status,
    404,
  );
});
test("review rechecks the Store assignment inside its transaction", async () => {
  const { id } = await created(),
    s = await login("store");
  db.revoke = true;
  assert.equal((await review(s, id)).response.status, 403);
  assert.equal(db.requests[0].status, "PENDING");
});
