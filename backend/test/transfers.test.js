import { test, before, beforeEach, afterEach, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "mock_transfers_only",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createApp } = await import("../src/app.js");
const { pool } = await import("../src/db.js");
const { today } = await import("../src/stock-values.js");
const origin = "http://localhost:5173",
  password = "Transfer test long password";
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
    this.transfers = [];
    this.transferOps = [];
    this.nextTransfer = 1;
    this.inactive = new Set();
    this.deleted = new Set();
    this.material.minimum_stock = "50.000";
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
          transfers: this.transfers,
          transferOps: this.transferOps,
        });
      },
      execute: this.execute.bind(this),
      commit: async () => {
        committed = true;
        if (this.commitLost) {
          this.commitLost = false;
          throw Object.assign(new Error("lost COMMIT"), { code: "ECONNRESET" });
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
    const own =
      q.includes("stock_transfers") ||
      q.includes("stock_transfer_operations") ||
      q.includes("WHERE code IN (?, ?)") ||
      (q.startsWith("SELECT s.location_code") &&
        q.includes("WHERE actor.role = 'STORE_MANAGER'"));
    if (!own || q.startsWith("SELECT t.*, DATE_FORMAT")) {
      const result = await super.execute(sql, values);
      if (q.startsWith("SELECT t.*, DATE_FORMAT"))
        result[0] = result[0].map((t) => ({
          ...t,
          transfer_id:
            this.transfers.find(
              (r) =>
                r.out_transaction_id === t.id || r.in_transaction_id === t.id,
            )?.id ?? null,
        }));
      return result;
    }
    this.calls.push({ q, values });
    if (this.fail)
      throw Object.assign(new Error("secret credentials"), {
        code: "ECONNREFUSED",
      });
    if (this.failAt && q.startsWith(this.failAt)) {
      this.failAt = "";
      throw Object.assign(new Error("injected transfer failure"), {
        code: "ECONNRESET",
      });
    }
    if (q.includes("WHERE code IN (?, ?)"))
      return [
        [...new Set(values)]
          .filter((code) => !this.deleted.has(code))
          .sort()
          .map((code) => ({
            code,
            name: code,
            is_active: this.inactive.has(code) ? 0 : 1,
          })),
      ];
    if (q.startsWith("SELECT s.location_code")) {
      const actor = this.users.find((u) => u.id === values[0]);
      return [
        this.stocks
          .filter(
            (s) =>
              actor?.is_active &&
              actor.role === "STORE_MANAGER" &&
              s.location_code === actor.assigned_location &&
              !this.inactive.has(s.location_code) &&
              s.material_code === values[1] &&
              this.material?.code === s.material_code,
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
    if (q.startsWith("SELECT operation_hash, kind, transfer_id"))
      return [
        this.transferOps.filter(
          (o) => o.actor_id === values[0] && o.request_key === values[1],
        ),
      ];
    if (q.startsWith("INSERT INTO stock_transfer_operations")) {
      const [actor_id, request_key, operation_hash, kind, transfer_id] = values;
      assert.ok(
        !this.transferOps.some(
          (o) => o.actor_id === actor_id && o.request_key === request_key,
        ),
      );
      this.transferOps.push({
        actor_id,
        request_key,
        operation_hash,
        kind,
        transfer_id,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("INSERT INTO stock_transfers")) {
      const [
        from_location_code,
        from_location_name,
        to_location_code,
        to_location_name,
        material_code,
        material_name,
        unit,
        quantity,
        sent_stock_version,
        reason,
        sent_by,
        sent_by_name,
        sent_date,
        out_transaction_id,
      ] = values;
      const id = this.nextTransfer++;
      this.transfers.push({
        id,
        from_location_code,
        from_location_name,
        to_location_code,
        to_location_name,
        material_code,
        material_name,
        unit,
        quantity,
        sent_stock_version,
        reason,
        sent_by,
        sent_by_name,
        sent_date,
        sent_day: sent_date,
        out_transaction_id,
        status: "IN_TRANSIT",
        sent_at: new Date().toISOString(),
        version: 1,
        received_by: null,
        received_by_name: null,
        received_at: null,
        in_transaction_id: null,
        issue_reason: "",
        issue_reported_by: null,
        issue_reported_by_name: null,
        issue_reported_at: null,
      });
      return [{ insertId: id, affectedRows: 1 }];
    }
    if (
      q.startsWith("SELECT id, from_location_code") ||
      q.startsWith("SELECT * FROM stock_transfers")
    )
      return [
        structuredClone(
          this.transfers.filter(
            (t) => t.id === values[0] && t.to_location_code === values[1],
          ),
        ),
      ];
    if (q.startsWith("UPDATE stock_transfers SET status = 'ISSUE_REPORTED'")) {
      const [
        issue_reason,
        issue_reported_by,
        issue_reported_by_name,
        id,
        version,
      ] = values;
      const row = this.transfers.find(
        (t) =>
          t.id === id && t.version === version && t.status === "IN_TRANSIT",
      );
      if (!row) return [{ affectedRows: 0 }];
      Object.assign(row, {
        issue_reason,
        issue_reported_by,
        issue_reported_by_name,
        status: "ISSUE_REPORTED",
        issue_reported_at: new Date().toISOString(),
        version: version + 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("UPDATE stock_transfers SET status = 'RECEIVED'")) {
      const [received_by, received_by_name, in_transaction_id, id, version] =
        values;
      const row = this.transfers.find(
        (t) =>
          t.id === id &&
          t.version === version &&
          ["IN_TRANSIT", "ISSUE_REPORTED"].includes(t.status),
      );
      if (!row) return [{ affectedRows: 0 }];
      Object.assign(row, {
        received_by,
        received_by_name,
        in_transaction_id,
        status: "RECEIVED",
        received_at: new Date().toISOString(),
        version: version + 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT r.*, DATE_FORMAT")) {
      assert.ok(q.includes("viewer.role = 'ADMIN'"));
      assert.ok(
        q.includes(
          "r.from_location_code = viewer.assigned_location OR r.to_location_code = viewer.assigned_location",
        ),
      );
      const actor = this.users.find((u) => u.id === values[0]);
      let index = 1;
      let rows = this.transfers.filter(
        (t) =>
          actor?.is_active &&
          (actor.role === "ADMIN" ||
            (actor.role === "STORE_MANAGER" &&
              !this.inactive.has(actor.assigned_location) &&
              [t.from_location_code, t.to_location_code].includes(
                actor.assigned_location,
              ))),
      );
      if (q.includes("AND r.to_location_code = viewer.assigned_location"))
        rows = rows.filter(
          (t) => t.to_location_code === actor.assigned_location,
        );
      if (q.includes("AND r.from_location_code = viewer.assigned_location"))
        rows = rows.filter(
          (t) => t.from_location_code === actor.assigned_location,
        );
      if (
        q.includes("AND (r.from_location_code = ? OR r.to_location_code = ?)")
      ) {
        const code = values[index];
        index += 2;
        rows = rows.filter((t) =>
          [t.from_location_code, t.to_location_code].includes(code),
        );
      }
      for (const [condition, predicate] of [
        ["AND r.status = ?", (t, v) => t.status === v],
        ["AND r.sent_date >= ?", (t, v) => t.sent_date >= v],
        ["AND r.sent_date <= ?", (t, v) => t.sent_date <= v],
        ["AND r.id < ?", (t, v) => t.id < v],
        ["AND r.id = ?", (t, v) => t.id === v],
      ])
        if (q.includes(condition)) {
          const value = values[index++];
          rows = rows.filter((t) => predicate(t, value));
        }
      if (q.includes("LOCATE(")) {
        const search = values[index];
        rows = rows.filter(
          (t) =>
            t.material_code.toLowerCase().includes(search) ||
            t.material_name.toLowerCase().includes(search),
        );
      }
      rows.sort((a, b) => b.id - a.id);
      const limit = /LIMIT (\d+)/.exec(q);
      return [structuredClone(limit ? rows.slice(0, Number(limit[1])) : rows)];
    }
    throw new Error(`Unexpected transfer query ${q}`);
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
    ["store", "STORE_MANAGER", "LOC-001"],
    ["store2", "STORE_MANAGER", "LOC-001"],
    ["dest", "STORE_MANAGER", "LOC-002"],
    ["dest2", "STORE_MANAGER", "LOC-002"],
    ["other", "STORE_MANAGER", "LOC-003"],
    ["admin", "ADMIN", "LOC-004"],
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
  db.stocks = [
    {
      location_code: "LOC-001",
      material_code: "M001",
      quantity: "100.000",
      version: 1,
      low_alert_open: 0,
    },
  ];
  server = createApp(db, config).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});
after(async () => pool.end());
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

const form = (fields = {}) => ({
  requestId: randomUUID(),
  fromLocationCode: "LOC-001",
  toLocationCode: "LOC-002",
  materialCode: "M001",
  quantity: 20,
  availableQuantity: 100,
  stockVersion: 1,
  reason: "Production replenishment",
  ...fields,
});
const send = (s, body = form()) =>
  request("/stock-transfers", { ...s, method: "POST", body });
const receive = (s, id, fields = {}) =>
  request(`/stock-transfers/${id}/receive`, {
    ...s,
    method: "PUT",
    body: {
      requestId: randomUUID(),
      locationCode: "LOC-002",
      version: 1,
      confirmFullQuantity: true,
      ...fields,
    },
  });
const issue = (s, id, fields = {}) =>
  request(`/stock-transfers/${id}/issue`, {
    ...s,
    method: "PUT",
    body: {
      requestId: randomUUID(),
      locationCode: "LOC-002",
      version: 1,
      issueReason: "Package damaged. Checking full count.",
      ...fields,
    },
  });
const balance = (code) =>
  Number(db.stocks.find((s) => s.location_code === code)?.quantity ?? 0);
const sent = async (fields = {}) => {
  const s = await login();
  const r = await send(s, form(fields));
  assert.equal(r.response.status, 201, JSON.stringify(r.data));
  return { s, id: r.data.transfer.id, transfer: r.data.transfer };
};
test("send deducts source exactly once and keeps quantity in transit", async () => {
  const { id, transfer } = await sent();
  assert.equal(balance("LOC-001"), 80);
  assert.equal(balance("LOC-002"), 0);
  assert.equal(db.stocks.length, 1);
  assert.equal(transfer.status, "IN_TRANSIT");
  assert.equal(transfer.sentTransactionId, "TXN-000001");
  assert.equal(transfer.receivedTransactionId, null);
  assert.equal(
    transfer.quantity + balance("LOC-001") + balance("LOC-002"),
    100,
  );
  assert.equal(db.history[0].type, "TRANSFER_OUT");
  assert.equal(db.transferOps[0].kind, "SEND");
  assert.match(id, /^TRF-\d{6}$/);
});
test("full receipt creates destination stock, links both history records and conserves quantity", async () => {
  const { id } = await sent(),
    d = await login("dest");
  const r = await receive(d, id);
  assert.equal(r.response.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.transfer.status, "RECEIVED");
  assert.equal(r.data.transfer.receivedTransactionId, "TXN-000002");
  assert.equal(balance("LOC-001"), 80);
  assert.equal(balance("LOC-002"), 20);
  assert.equal(balance("LOC-001") + balance("LOC-002"), 100);
  assert.equal(db.history[1].type, "TRANSFER_IN");
  const history = await request("/transactions", await login("admin"));
  assert.equal(history.response.status, 200);
  assert.ok(
    history.data.transactions.every(
      (t) => t.referenceRequestId === id && t.referenceTransferId === id,
    ),
  );
});
test("receiving adds to an existing destination balance rather than replacing it", async () => {
  db.stocks.push({
    location_code: "LOC-002",
    material_code: "M001",
    quantity: "30.500",
    version: 8,
    low_alert_open: 1,
  });
  const { id } = await sent({ quantity: 20.125 });
  const r = await receive(await login("dest"), id);
  assert.equal(r.response.status, 200);
  assert.equal(balance("LOC-002"), 50.625);
  assert.equal(db.stocks[1].version, 9);
});
test("issue does not move stock and can later resolve through full receipt", async () => {
  const { id } = await sent(),
    d = await login("dest");
  const r = await issue(d, id);
  assert.equal(r.response.status, 200);
  assert.equal(r.data.transfer.status, "ISSUE_REPORTED");
  assert.equal(balance("LOC-001"), 80);
  assert.equal(balance("LOC-002"), 0);
  assert.equal(db.history.length, 1);
  assert.equal(db.stocks.length, 1);
  const done = await receive(d, id, { version: 2 });
  assert.equal(done.response.status, 200);
  assert.equal(done.data.transfer.status, "RECEIVED");
  assert.equal(done.data.transfer.issueReason, r.data.transfer.issueReason);
  assert.equal(done.data.transfer.issueReportedBy, "dest");
  assert.ok(done.data.transfer.issueResolvedAt);
  assert.equal(balance("LOC-002"), 20);
});
test("same SEND key replays before stale availability checks and never deducts twice", async () => {
  const s = await login(),
    body = form();
  const a = await send(s, body),
    b = await send(s, body);
  assert.equal(a.response.status, 201);
  assert.equal(b.response.status, 200);
  assert.equal(b.data.replayed, true);
  assert.equal(a.data.transfer.id, b.data.transfer.id);
  assert.equal(db.transfers.length, 1);
  assert.equal(db.history.length, 1);
  assert.equal(balance("LOC-001"), 80);
});
test("same RECEIVE key replays without adding twice", async () => {
  const { id } = await sent(),
    d = await login("dest"),
    key = randomUUID();
  assert.equal((await receive(d, id, { requestId: key })).response.status, 200);
  const r = await receive(d, id, { requestId: key });
  assert.equal(r.data.replayed, true);
  assert.equal(db.history.length, 2);
  assert.equal(balance("LOC-002"), 20);
});
test("same ISSUE key replays even after receipt, preserving issue record", async () => {
  const { id } = await sent(),
    d = await login("dest"),
    key = randomUUID();
  assert.equal((await issue(d, id, { requestId: key })).response.status, 200);
  await receive(d, id, { version: 2 });
  const replay = await issue(d, id, { requestId: key });
  assert.equal(replay.response.status, 200);
  assert.equal(replay.data.replayed, true);
  assert.equal(replay.data.transfer.status, "RECEIVED");
  assert.equal(db.history.length, 2);
});
test("send replay returns current received state and original transaction link", async () => {
  const s = await login(),
    body = form(),
    r = await send(s, body);
  await receive(await login("dest"), r.data.transfer.id);
  db.inactive.add("LOC-002");
  const replay = await send(s, body);
  assert.equal(replay.response.status, 200);
  assert.equal(replay.data.transfer.status, "RECEIVED");
  assert.equal(balance("LOC-001"), 80);
});
test("different SEND body cannot reuse an operation ID", async () => {
  const s = await login(),
    body = form();
  await send(s, body);
  const r = await send(s, { ...body, reason: "Different reason" });
  assert.equal(r.response.status, 409);
  assert.equal(r.data.code, "TRANSFER_ID_CONFLICT");
  assert.equal(db.history.length, 1);
});
test("operation ID cannot change from ISSUE to RECEIVE", async () => {
  const { id } = await sent(),
    d = await login("dest"),
    key = randomUUID();
  await issue(d, id, { requestId: key });
  const r = await receive(d, id, { requestId: key, version: 2 });
  assert.equal(r.response.status, 409);
  assert.equal(r.data.code, "TRANSFER_ID_CONFLICT");
  assert.equal(balance("LOC-002"), 0);
});
for (const kind of ["SEND", "RECEIVE", "ISSUE"])
  test(`lost ${kind} COMMIT response is recovered by the same durable key`, async () => {
    const source = await login();
    let actor = source,
      id,
      body = form();
    if (kind !== "SEND") {
      id = (await send(source)).data.transfer.id;
      actor = await login("dest");
      body = { requestId: randomUUID() };
    }
    const action = () =>
      kind === "SEND"
        ? send(actor, body)
        : kind === "RECEIVE"
          ? receive(actor, id, body)
          : issue(actor, id, body);
    db.commitLost = true;
    assert.equal((await action()).response.status, 503);
    const result = await action();
    assert.equal(result.response.status, 200);
    assert.equal(result.data.replayed, true);
    assert.equal(db.transfers.length, 1);
    assert.equal(db.history.length, kind === "RECEIVE" ? 2 : 1);
    assert.equal(balance("LOC-001"), 80);
    assert.equal(balance("LOC-002"), kind === "RECEIVE" ? 20 : 0);
  });
for (const stage of [
  "UPDATE warehouse_stock",
  "INSERT INTO stock_transactions",
  "INSERT INTO stock_alert_outbox",
  "INSERT INTO stock_transfers",
  "INSERT INTO stock_transfer_operations",
])
  test(`send rolls back all changes if ${stage} fails`, async () => {
    const s = await login();
    db.failAt = stage;
    const r = await send(s, form({ quantity: 60 }));
    assert.equal(r.response.status, 503);
    assert.equal(balance("LOC-001"), 100);
    assert.equal(db.stocks[0].version, 1);
    assert.equal(db.history.length, 0);
    assert.equal(db.outbox.length, 0);
    assert.equal(db.transfers.length, 0);
    assert.equal(db.transferOps.length, 0);
  });
for (const stage of [
  "INSERT INTO warehouse_stock",
  "UPDATE warehouse_stock",
  "INSERT INTO stock_transactions",
  "INSERT INTO stock_alert_outbox",
  "UPDATE stock_transfers SET status = 'RECEIVED'",
  "INSERT INTO stock_transfer_operations",
])
  test(`receive rolls back destination, history and status if ${stage} fails`, async () => {
    const { id } = await sent(),
      d = await login("dest");
    db.failAt = stage;
    const r = await receive(d, id);
    assert.equal(r.response.status, 503);
    assert.equal(db.stocks.length, 1);
    assert.equal(balance("LOC-002"), 0);
    assert.equal(db.transfers[0].status, "IN_TRANSIT");
    assert.equal(db.history.length, 1);
    assert.equal(db.outbox.length, 0);
    assert.equal(db.transferOps.length, 1);
  });
test("issue failure rolls back status and operation record", async () => {
  const { id } = await sent(),
    d = await login("dest");
  db.failAt = "INSERT INTO stock_transfer_operations";
  assert.equal((await issue(d, id)).response.status, 503);
  assert.equal(db.transfers[0].status, "IN_TRANSIT");
  assert.equal(db.transferOps.length, 1);
  assert.equal(db.history.length, 1);
});
test("two destination managers can only receive one transfer once", async () => {
  const { id } = await sent(),
    a = await login("dest"),
    b = await login("dest2");
  const results = await Promise.all([receive(a, id), receive(b, id)]);
  assert.deepEqual(results.map((r) => r.response.status).sort(), [200, 409]);
  assert.equal(balance("LOC-002"), 20);
  assert.equal(db.history.length, 2);
});
test("two source managers cannot overspend a shared stock snapshot", async () => {
  const a = await login(),
    b = await login("store2");
  const r = await Promise.all([
    send(a, form({ quantity: 70 })),
    send(b, form({ quantity: 70 })),
  ]);
  assert.deepEqual(r.map((x) => x.response.status).sort(), [201, 409]);
  assert.equal(balance("LOC-001"), 30);
  assert.equal(db.transfers.length, 1);
  assert.equal(db.outbox.length, 1);
});
test("parallel duplicate SENDs with same key return one transfer", async () => {
  const s = await login(),
    body = form();
  const r = await Promise.all([send(s, body), send(s, body)]);
  assert.deepEqual(r.map((x) => x.response.status).sort(), [200, 201]);
  assert.equal(db.transfers.length, 1);
  assert.equal(balance("LOC-001"), 80);
});
test("issue/receive race cannot silently change stock twice", async () => {
  const { id } = await sent(),
    d = await login("dest");
  const r = await Promise.all([issue(d, id), receive(d, id)]);
  assert.deepEqual(r.map((x) => x.response.status).sort(), [200, 409]);
  assert.equal(
    db.history.length,
    db.transfers[0].status === "RECEIVED" ? 2 : 1,
  );
});
test("read scope includes both locations and other managers at the same location", async () => {
  const { id } = await sent();
  for (const name of ["store", "store2", "dest", "dest2", "admin"]) {
    const r = await request(`/stock-transfers/${id}`, await login(name));
    assert.equal(r.response.status, 200, name);
  }
  for (const name of ["other"]) {
    const r = await request(`/stock-transfers/${id}`, await login(name));
    assert.equal(r.response.status, 404);
    assert.deepEqual(
      (await request("/stock-transfers", await login(name))).data.transfers,
      [],
    );
  }
});
test("production and anonymous accounts cannot read transfers", async () => {
  assert.equal((await request("/stock-transfers")).response.status, 401);
  assert.equal(
    (await request("/stock-transfers", await login("production"))).response
      .status,
    403,
  );
});
test("Admin can read globally but cannot send or confirm receipt", async () => {
  const { id } = await sent(),
    a = await login("admin");
  assert.equal((await send(a)).response.status, 403);
  assert.equal((await receive(a, id)).response.status, 403);
  assert.equal((await issue(a, id)).response.status, 403);
  assert.equal(
    (await request("/stock-transfers/snapshot/M001", a)).response.status,
    403,
  );
});
test("sender and unrelated manager cannot receive or report incoming issues", async () => {
  const { s, id } = await sent();
  for (const actor of [s, await login("other")]) {
    const loc = actor === s ? "LOC-001" : "LOC-003";
    assert.equal(
      (await receive(actor, id, { locationCode: loc })).response.status,
      404,
    );
    assert.equal(
      (await issue(actor, id, { locationCode: loc })).response.status,
      404,
    );
  }
  assert.equal(balance("LOC-002"), 0);
});
test("forged source and destination assignment are rejected", async () => {
  const s = await login();
  assert.equal(
    (await send(s, form({ fromLocationCode: "LOC-003" }))).response.status,
    403,
  );
  const { id } = await sent();
  assert.equal(
    (await receive(await login("dest"), id, { locationCode: "LOC-001" }))
      .response.status,
    403,
  );
});
test("actor role and assignment are rechecked inside write transaction", async () => {
  const s = await login();
  db.demoteActor = true;
  assert.equal((await send(s)).response.status, 403);
  assert.equal(db.transfers.length, 0);
});
test("CSRF and trusted Origin are required for transfer mutation", async () => {
  const s = await login();
  assert.equal((await send({ cookie: s.cookie })).response.status, 403);
  assert.equal(
    (
      await request("/stock-transfers", {
        ...s,
        method: "POST",
        body: form(),
        requestOrigin: "https://evil.example",
      })
    ).response.status,
    403,
  );
  assert.equal(db.transfers.length, 0);
});
test("snapshot is fresh, location scoped, and requires an existing stock row", async () => {
  const s = await login();
  const r = await request("/stock-transfers/snapshot/M001", s);
  assert.equal(r.response.status, 200);
  assert.equal(r.data.snapshot.quantity, 100);
  assert.equal(r.data.snapshot.version, 1);
  assert.equal(r.data.snapshot.locationCode, "LOC-001");
  assert.equal(
    (await request("/stock-transfers/snapshot/M001", await login("dest")))
      .response.status,
    404,
  );
  assert.equal(
    (await request("/stock-transfers/snapshot/M001?location=LOC-002", s))
      .response.status,
    400,
  );
});
for (const fields of [
  { availableQuantity: 99 },
  { stockVersion: 2 },
  { quantity: 101 },
])
  test(`stale or excessive send rejected ${JSON.stringify(fields)}`, async () => {
    const r = await send(await login(), form(fields));
    assert.equal(r.response.status, 409);
    assert.equal(balance("LOC-001"), 100);
    assert.equal(db.transfers.length, 0);
  });
test("quantity returned to same value after another movement still rejects old stock version", async () => {
  db.stocks[0].version = 3;
  assert.equal((await send(await login())).data.code, "TRANSFER_STOCK_CHANGED");
});
for (const fields of [
  { quantity: 0 },
  { quantity: -1 },
  { quantity: 0.0001 },
  { quantity: 1000000000 },
  { quantity: "20" },
  { stockVersion: 0 },
  { requestId: "bad" },
  { toLocationCode: "LOC-001" },
  { reason: "" },
  { reason: "x".repeat(501) },
  { extra: "bad" },
])
  test(`invalid send is rejected before stock writes ${Object.keys(fields).join(",")} ${String(Object.values(fields)[0]).slice(0, 15)}`, async () => {
    const r = await send(await login(), form(fields));
    assert.equal(r.response.status, 400);
    assert.equal(db.transfers.length, 0);
  });
test("same-state receive/report attempts and stale versions are rejected", async () => {
  const { id } = await sent(),
    d = await login("dest");
  assert.equal(
    (await receive(d, id, { confirmFullQuantity: false })).response.status,
    400,
  );
  assert.equal((await issue(d, id, { issueReason: " " })).response.status, 400);
  assert.equal(
    (await receive(d, id, { version: 9 })).data.code,
    "TRANSFER_CHANGED",
  );
  await issue(d, id);
  assert.equal(
    (await issue(d, id, { version: 2 })).data.code,
    "TRANSFER_ISSUE_ALREADY_REPORTED",
  );
  assert.equal((await receive(d, id)).data.code, "TRANSFER_CHANGED");
  await receive(d, id, { version: 2 });
  assert.equal(
    (await receive(d, id, { version: 3 })).data.code,
    "TRANSFER_ALREADY_RECEIVED",
  );
  assert.equal(
    (await issue(d, id, { version: 3 })).data.code,
    "TRANSFER_ALREADY_RECEIVED",
  );
});
test("inactive destination blocks new send without deducting source", async () => {
  db.inactive.add("LOC-002");
  const r = await send(await login());
  assert.equal(r.data.code, "TRANSFER_LOCATION_UNAVAILABLE");
  assert.equal(balance("LOC-001"), 100);
});
test("inactive source after send does not strand receipt at an active destination", async () => {
  const { id } = await sent();
  db.inactive.add("LOC-001");
  assert.equal((await receive(await login("dest"), id)).response.status, 200);
  assert.equal(balance("LOC-002"), 20);
});
test("changed material unit blocks receipt and rolls back destination insert", async () => {
  const { id } = await sent();
  db.material.unit = "pcs";
  const r = await receive(await login("dest"), id);
  assert.equal(r.data.code, "TRANSFER_UNIT_CHANGED");
  assert.equal(db.stocks.length, 1);
  assert.equal(db.history.length, 1);
});
test("renamed material retains transfer snapshot while current history uses current material name", async () => {
  const { id, transfer } = await sent();
  db.material.name = "Renamed Cotton";
  const r = await receive(await login("dest"), id);
  assert.equal(r.data.transfer.materialName, transfer.materialName);
  assert.equal(db.history[1].material_name, "Renamed Cotton");
});
test("destination overflow cannot mark transfer received", async () => {
  const { id } = await sent();
  db.stocks.push({
    location_code: "LOC-002",
    material_code: "M001",
    quantity: "999999999.999",
    version: 1,
    low_alert_open: 0,
  });
  const r = await receive(await login("dest"), id);
  assert.equal(r.data.code, "STOCK_LIMIT");
  assert.equal(db.transfers[0].status, "IN_TRANSIT");
  assert.equal(db.history.length, 1);
});
test("source version exhaustion is rejected without movement", async () => {
  db.stocks[0].version = 4294967295;
  const r = await send(await login(), form({ stockVersion: 4294967295 }));
  assert.equal(r.data.code, "STOCK_VERSION_LIMIT");
  assert.equal(balance("LOC-001"), 100);
});
test("three-decimal transfer arithmetic stays exact across both locations", async () => {
  const { id } = await sent({ quantity: 0.125 });
  await receive(await login("dest"), id);
  assert.equal(balance("LOC-001"), 99.875);
  assert.equal(balance("LOC-002"), 0.125);
});
test("source low episode is queued once and destination has an independent low episode", async () => {
  const { id, s } = await sent({ quantity: 60 });
  assert.equal(db.outbox.length, 1);
  await send(s, form({ quantity: 10, availableQuantity: 40, stockVersion: 2 }));
  assert.equal(db.outbox.length, 1);
  await receive(await login("dest"), id);
  assert.equal(db.outbox.length, 1);
  const history = db.history;
  assert.equal(history.length, 3);
});
test("first destination receipt below minimum queues its own alert", async () => {
  const { id } = await sent();
  await receive(await login("dest"), id);
  assert.equal(db.outbox.length, 1);
  assert.equal(db.outbox[0].payload_json.locationCode, "LOC-002");
});
test("direction, status, date, material search and cursor pagination work together", async () => {
  const { s } = await sent();
  await send(s, form({ quantity: 10, availableQuantity: 80, stockVersion: 2 }));
  const outgoing = await request(
    "/stock-transfers?direction=OUTGOING&limit=1",
    s,
  );
  assert.equal(outgoing.data.transfers.length, 1);
  assert.equal(outgoing.data.hasMore, true);
  const next = await request(
    `/stock-transfers?beforeId=${outgoing.data.nextBeforeId}`,
    s,
  );
  assert.equal(next.data.transfers.length, 1);
  assert.notEqual(next.data.transfers[0].id, outgoing.data.transfers[0].id);
  assert.equal(
    (await request("/stock-transfers?direction=INCOMING", s)).data.transfers
      .length,
    0,
  );
  const d = await login("dest");
  assert.equal(
    (
      await request(
        `/stock-transfers?direction=INCOMING&search=m001&status=IN_TRANSIT&fromDate=${today()}&toDate=${today()}`,
        d,
      )
    ).data.transfers.length,
    2,
  );
  assert.equal(
    (await request("/stock-transfers?search=%25", d)).data.transfers.length,
    0,
  );
  const a = await login("admin");
  assert.equal(
    (await request("/stock-transfers?location=LOC-002", a)).data.transfers
      .length,
    2,
  );
  assert.equal(
    (await request("/stock-transfers?location=LOC-003", a)).data.transfers
      .length,
    0,
  );
});
for (const query of [
  "limit=0",
  "limit=501",
  "status=PENDING",
  "direction=BAD",
  "fromDate=2026-02-30",
  "fromDate=2026-12-01&toDate=2026-11-01",
  "beforeId=0",
  "extra=bad",
])
  test(`invalid list query is rejected ${query}`, async () => {
    assert.equal(
      (await request(`/stock-transfers?${query}`, await login())).response
        .status,
      400,
    );
  });
test("Store cannot broaden list location and Admin cannot request personal direction", async () => {
  assert.equal(
    (await request("/stock-transfers?location=LOC-002", await login())).response
      .status,
    403,
  );
  assert.equal(
    (await request("/stock-transfers?direction=OUTGOING", await login("admin")))
      .response.status,
    400,
  );
});
test("SQL-looking reason and search are bound data, not executable SQL", async () => {
  const reason = "x'; DROP TABLE users; --",
    { id } = await sent({ reason });
  assert.equal(db.transfers[0].reason, reason);
  const d = await login("dest");
  const r = await request(
    "/stock-transfers?search=" + encodeURIComponent(reason),
    d,
  );
  assert.equal(r.response.status, 200);
  assert.equal(r.data.transfers.length, 0);
  const sql = db.calls.filter((c) => c.q.includes("stock_transfers"));
  assert.ok(sql.every((c) => !c.q.includes(reason)));
  assert.ok(sql.some((c) => c.values.includes(reason)));
  assert.equal(
    (await request("/stock-transfers/" + id, d)).data.transfer.reason,
    reason,
  );
});
test("DB failure is generic and does not expose SQL or credentials", async () => {
  const s = await login();
  db.failAt = "SELECT r.*";
  const r = await request("/stock-transfers", s);
  assert.equal(r.response.status, 503);
  assert.doesNotMatch(
    JSON.stringify(r.data),
    /secret|credentials|SELECT|stock_transfers/,
  );
});
test("send lock order and receive lock order keep stock ahead of transfer lock", async () => {
  const { id } = await sent();
  const start = db.calls.length;
  await receive(await login("dest"), id);
  const calls = db.calls.slice(start).map((c) => c.q);
  const stock = calls.findIndex((q) =>
      q.startsWith("SELECT quantity, version, low_alert_open"),
    ),
    transfer = calls.findIndex((q) =>
      q.startsWith("SELECT * FROM stock_transfers"),
    );
  assert.ok(stock >= 0 && transfer > stock);
  assert.ok(
    calls.some((q) =>
      q.includes("WHERE code IN (?, ?) ORDER BY code FOR SHARE"),
    ),
  );
});
test("deadlock before commit retries the DB-only transaction", async () => {
  const s = await login();
  db.deadlock = true;
  const r = await send(s);
  assert.equal(r.response.status, 201);
  assert.equal(db.history.length, 1);
  assert.equal(balance("LOC-001"), 80);
});

test("transfer version exhaustion blocks both receipt and issue without moving stock", async () => {
  const { id } = await sent(),
    d = await login("dest");
  db.transfers[0].version = 4294967295;
  for (const action of [receive, issue])
    assert.equal(
      (await action(d, id, { version: 4294967295 })).data.code,
      "TRANSFER_VERSION_LIMIT",
    );
  assert.equal(db.stocks.length, 1);
  assert.equal(db.history.length, 1);
  assert.equal(db.transfers[0].status, "IN_TRANSIT");
});
test("full source quantity can be transferred leaving zero available", async () => {
  const { id } = await sent({ quantity: 100 });
  assert.equal(balance("LOC-001"), 0);
  assert.equal((await receive(await login("dest"), id)).response.status, 200);
  assert.equal(balance("LOC-002"), 100);
});
test("missing destination and missing source material cannot send stock", async () => {
  const s = await login();
  db.deleted.add("LOC-002");
  assert.equal((await send(s)).data.code, "TRANSFER_LOCATION_UNAVAILABLE");
  db.deleted.clear();
  db.material = null;
  assert.equal((await send(s)).data.code, "TRANSFER_STOCK_MISSING");
  assert.equal(balance("LOC-001"), 100);
});