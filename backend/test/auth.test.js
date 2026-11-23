import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";

Object.assign(process.env, {
  CLIENT_ORIGIN: "http://localhost:5173",
  DB_HOST: "127.0.0.1",
  DB_NAME: "not_used_in_mock_tests",
  DB_USER: "test",
  DB_PASSWORD: "test",
});
const { createApp } = await import("../src/app.js");
const { hashToken } = await import("../src/security.js");
const { pool, inTransaction } = await import("../src/db.js");
const password = "A long test password 2026!";
const origin = "http://localhost:5173";
const config = {
  origin,
  production: false,
  cookieName: "sumithra_sid",
  trustProxyHops: 0,
};

class FakeDatabase {
  constructor() {
    this.users = [];
    this.sessions = new Map();
    this.fail = false;
    this.calls = [];
  }
  async execute(sql, values = []) {
    if (this.fail)
      throw Object.assign(new Error("sensitive SQL password must not leak"), {
        code: "ECONNREFUSED",
      });
    const q = sql.replace(/\s+/g, " ").trim();
    this.calls.push({ q, values });
    if (q === "SELECT 1") return [[{ 1: 1 }]];
    if (q.includes("WHERE u.username = ?"))
      return [[...this.users.filter((u) => u.username === values[0])]];
    if (q.includes("FROM users WHERE id = ? FOR SHARE"))
      return [[...this.users.filter((u) => u.id === values[0])]];
    if (q.startsWith("SELECT is_active FROM locations"))
      return [[{ is_active: 1 }]];
    if (q.startsWith("INSERT INTO auth_sessions")) {
      const [token_hash, user_id, csrf_token, remember_me] = values;
      this.sessions.set(token_hash, {
        token_hash,
        user_id,
        csrf_token,
        remember_me,
        valid: true,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.includes("FROM auth_sessions s")) {
      const session = this.sessions.get(values[0]);
      const user = this.users.find((u) => u.id === session?.user_id);
      return [
        [
          ...(session?.valid &&
          user?.is_active &&
          (user.role === "ADMIN" || user.location_active)
            ? [{ ...user, ...session }]
            : []),
        ],
      ];
    }
    if (q.startsWith("UPDATE auth_sessions"))
      return [{ affectedRows: this.sessions.has(values[1]) ? 1 : 0 }];
    if (q === "DELETE FROM auth_sessions WHERE token_hash = ?")
      return [{ affectedRows: Number(this.sessions.delete(values[0])) }];
    if (q === "DELETE FROM auth_sessions WHERE user_id = ?") {
      for (const [key, session] of this.sessions)
        if (session.user_id === values[0]) this.sessions.delete(key);
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT id, full_name"))
      return [this.users.map(({ password_hash, ...user }) => user)];
    if (q.startsWith("SELECT code, name FROM locations"))
      return [[{ code: "LOC-001", name: "Polgahawela" }]];
    throw new Error(`Unimplemented fake query: ${q}`);
  }
  async getConnection() {
    const snapshot = structuredClone(this.sessions);
    return {
      execute: this.execute.bind(this),
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {
        this.sessions = snapshot;
      },
      release() {},
      destroy() {},
    };
  }
}
const db = new FakeDatabase();
let server, base, passwordHash;
before(async () => {
  passwordHash = await bcrypt.hash(password, 4);
  server = createApp(db, config).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});
beforeEach(() => {
  db.fail = false;
  db.calls = [];
  db.sessions.clear();
  db.users = [
    {
      id: "U1",
      full_name: "Test Admin",
      username: "admin",
      contact_number: "0711111111",
      password_hash: passwordHash,
      role: "ADMIN",
      assigned_location: "LOC-001",
      location_name: "Polgahawela",
      location_active: 1,
      is_active: 1,
    },
  ];
});

async function request(
  path,
  { method = "GET", body, cookie, csrf, requestOrigin = origin } = {},
) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Origin: requestOrigin,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { response, data: await response.json() };
}
async function login(rememberMe = false) {
  const result = await request("/auth/login", {
    method: "POST",
    body: { username: "admin", password, rememberMe },
  });
  return {
    ...result,
    cookie: result.response.headers.get("set-cookie")?.split(";")[0],
    csrf: result.data.csrfToken,
  };
}

test("login hashes session token in DB and never returns password/hash", async () => {
  const result = await login();
  assert.equal(result.response.status, 200);
  assert.equal(result.data.user.role, "ADMIN");
  assert.equal(result.data.user.password_hash, undefined);
  assert.equal(result.data.user.password, undefined);
  const rawToken = result.cookie.split("=")[1];
  assert.ok(db.sessions.has(hashToken(rawToken)));
  assert.ok(!db.sessions.has(rawToken));
  const cookie = result.response.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.doesNotMatch(cookie, /Max-Age|Expires/i);
});
test("Remember Me sets a 30 day cookie and DB flag", async () => {
  const result = await login(true);
  assert.match(result.response.headers.get("set-cookie"), /Max-Age=2592000/);
  assert.equal([...db.sessions.values()][0].remember_me, true);
});
test("session can restore a signed-in account", async () => {
  const session = await login();
  const result = await request("/auth/me", session);
  assert.equal(result.response.status, 200);
  assert.equal(result.data.user.id, "U1");
});
test("wrong password gives a generic 401", async () => {
  const result = await request("/auth/login", {
    method: "POST",
    body: { username: "admin", password: "wrong", rememberMe: false },
  });
  assert.equal(result.response.status, 401);
  assert.equal(result.data.message, "Invalid username or password.");
  assert.equal(db.sessions.size, 0);
});
test("SQL injection username is rejected before a login query", async () => {
  const result = await request("/auth/login", {
    method: "POST",
    body: { username: "' OR 1=1 --", password },
  });
  assert.equal(result.response.status, 400);
  assert.equal(db.calls.length, 0);
});
test("client-supplied ADMIN role is rejected rather than trusted", async () => {
  const result = await request("/auth/login", {
    method: "POST",
    body: { username: "admin", password, role: "ADMIN" },
  });
  assert.equal(result.response.status, 400);
});
test("untrusted Origin cannot log in", async () => {
  const result = await request("/auth/login", {
    method: "POST",
    requestOrigin: "https://evil.example",
    body: { username: "admin", password },
  });
  assert.equal(result.response.status, 403);
  assert.equal(db.sessions.size, 0);
});
test("bad or missing cookies are rejected", async () => {
  assert.equal((await request("/auth/me")).response.status, 401);
  assert.equal(
    (await request("/auth/me", { cookie: "sumithra_sid=tampered" })).response
      .status,
    401,
  );
});
test("expired and deactivated-user sessions are rejected", async () => {
  let session = await login();
  [...db.sessions.values()][0].valid = false;
  assert.equal((await request("/auth/me", session)).response.status, 401);
  session = await login();
  db.users[0].is_active = 0;
  assert.equal((await request("/auth/me", session)).response.status, 401);
});
test("logout rejects missing CSRF token and revokes a valid session", async () => {
  const session = await login();
  assert.equal(
    (
      await request("/auth/logout", {
        method: "POST",
        body: {},
        cookie: session.cookie,
      })
    ).response.status,
    403,
  );
  assert.equal(db.sessions.size, 1);
  assert.equal(
    (await request("/auth/logout", { ...session, method: "POST", body: {} }))
      .response.status,
    200,
  );
  assert.equal(db.sessions.size, 0);
  assert.equal((await request("/auth/me", session)).response.status, 401);
});
test("role authorization blocks Store and Production managers from user administration", async () => {
  for (const role of ["STORE_MANAGER", "PRODUCTION_MANAGER"]) {
    db.users[0].role = role;
    const session = await login();
    assert.equal((await request("/users", session)).response.status, 403);
    assert.equal(
      (await request("/users/locations", session)).response.status,
      403,
    );
  }
});
test("Admin user list omits password hashes", async () => {
  const session = await login();
  const result = await request("/users", session);
  assert.equal(result.response.status, 200);
  assert.equal(result.data.users[0].password_hash, undefined);
});
test("DB outage returns 503 without leaking SQL or credentials", async () => {
  db.fail = true;
  const result = await request("/auth/login", {
    method: "POST",
    body: { username: "admin", password },
  });
  assert.equal(result.response.status, 503);
  assert.doesNotMatch(
    JSON.stringify(result.data),
    /sensitive SQL|password must/,
  );
});
test("oversized bcrypt passwords are rejected instead of silently truncated", async () => {
  const result = await request("/auth/login", {
    method: "POST",
    body: { username: "admin", password: "a".repeat(73) },
  });
  assert.equal(result.response.status, 400);
});
test("logout-all revokes every session belonging to this user", async () => {
  const one = await login();
  const two = await login(true);
  assert.equal(db.sessions.size, 2);
  assert.equal(
    (await request("/auth/logout-all", { ...one, method: "POST", body: {} }))
      .response.status,
    200,
  );
  assert.equal((await request("/auth/me", two)).response.status, 401);
});
test("second login from the same browser replaces the previous session", async () => {
  const one = await login();
  const two = await request("/auth/login", {
    method: "POST",
    cookie: one.cookie,
    body: { username: "admin", password, rememberMe: false },
  });
  assert.equal(two.response.status, 200);
  assert.equal(db.sessions.size, 1);
  assert.equal((await request("/auth/me", one)).response.status, 401);
});
test("transaction helper retries a deadlock but never blindly retries a failed COMMIT", async () => {
  let runs = 0;
  let rollbacks = 0;
  const mock = {
    async getConnection() {
      return {
        beginTransaction: async () => {},
        execute: async () => {},
        commit: async () => {},
        rollback: async () => {
          rollbacks += 1;
        },
        release() {},
      };
    },
  };
  await inTransaction(mock, async () => {
    runs += 1;
    if (runs === 1)
      throw Object.assign(new Error(), { code: "ER_LOCK_DEADLOCK" });
  });
  assert.equal(runs, 2);
  assert.equal(rollbacks, 1);
  runs = 0;
  const unknown = {
    async getConnection() {
      return {
        beginTransaction: async () => {},
        commit: async () => {
          throw Object.assign(new Error(), { code: "ECONNRESET" });
        },
        rollback: async () => {},
        release() {},
      };
    },
  };
  await assert.rejects(
    inTransaction(unknown, async () => {
      runs += 1;
    }),
  );
  assert.equal(runs, 1);
});

test("production login uses Secure and the __Host cookie prefix", async () => {
  const secureServer = createApp(db, {
    ...config,
    production: true,
    cookieName: "__Host-sumithra_sid",
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => secureServer.once("listening", resolve));
  try {
    const response = await fetch(
      `http://127.0.0.1:${secureServer.address().port}/api/auth/login`,
      {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ username: "admin", password, rememberMe: true }),
      },
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get("set-cookie"), /^__Host-sumithra_sid=/);
    assert.match(response.headers.get("set-cookie"), /; Secure/);
    assert.doesNotMatch(response.headers.get("set-cookie"), /Domain=/);
  } finally {
    await new Promise((resolve) => secureServer.close(resolve));
  }
});

test("role is read from the DB again rather than trusted from a prior session response", async () => {
  const session = await login();
  db.users[0].role = "PRODUCTION_MANAGER";
  assert.equal((await request("/users", session)).response.status, 403);
});

test("new account passwords are validated and Confirm Password must match", async () => {
  const session = await login();
  const body = {
    fullName: "New Person",
    contactNumber: "0711111111",
    username: "newuser",
    role: "STORE_MANAGER",
    assignedLocation: "LOC-001",
    password: "short",
    confirmPassword: "different",
  };
  const result = await request("/users", { ...session, method: "POST", body });
  assert.equal(result.response.status, 400);
  assert.ok(result.data.fields.password);
  assert.ok(result.data.fields.confirmPassword);
});

test("admin account writes also require CSRF protection", async () => {
  const session = await login();
  const result = await request("/users", {
    method: "POST",
    cookie: session.cookie,
    body: {},
  });
  assert.equal(result.response.status, 403);
});

test("malformed JSON is a 400 rather than an exception response with a stack trace", async () => {
  const response = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{ broken",
  });
  assert.equal(response.status, 400);
  const data = await response.json();
  assert.equal(data.code, "INVALID_BODY");
  assert.equal(data.stack, undefined);
});
