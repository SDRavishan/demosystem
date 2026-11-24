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
const { hashToken, publicUser } = await import("../src/security.js");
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
    this.locations = [];
    this.forceDuplicate = false;
    this.sessions = new Map();
    this.fail = false;
    this.calls = [];
    this.nextUserNumber = 4;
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
      return [
        this.locations
          .filter((row) => row.code === values[0])
          .map((row) => ({ is_active: row.is_active })),
      ];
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
    if (q.startsWith("SELECT id, full_name")) {
      const selected = q.includes("WHERE id = ?")
        ? this.users.filter((user) => user.id === values[0])
        : this.users;
      return [selected.map(({ password_hash, ...user }) => user)];
    }
    if (q.startsWith("SELECT id FROM users WHERE role = 'ADMIN'"))
      return [
        this.users.filter((user) => user.role === "ADMIN" && user.is_active),
      ];
    if (q.startsWith("SELECT code FROM locations")) {
      const rows = q.includes("WHERE name = ?")
        ? this.locations.filter(
            (row) =>
              row.name.toLowerCase() === values[0].toLowerCase() &&
              row.code !== values[1],
          )
        : this.locations.filter(
            (row) =>
              row.code === values[0] &&
              (!q.includes("is_active = 1") || row.is_active),
          );
      return [rows.map(({ code }) => ({ code }))];
    }
    if (q.startsWith("SELECT id FROM users WHERE assigned_location"))
      return [
        this.users
          .filter((row) => row.assigned_location === values[0] && row.is_active)
          .slice(0, 1),
      ];
    if (q.startsWith("SELECT code, name, contact_number")) {
      let selected = this.locations;
      if (q.includes("is_active = 1"))
        selected = selected.filter((row) => row.is_active);
      if (q.includes("code = ?"))
        selected = selected.filter((row) => row.code === values[0]);
      return [structuredClone(selected)];
    }
    if (q.startsWith("INSERT INTO locations")) {
      const [code, name, contact_number] = values;
      if (
        this.forceDuplicate ||
        this.locations.some(
          (row) =>
            row.code === code || row.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw Object.assign(new Error("duplicate location"), {
          code: "ER_DUP_ENTRY",
        });
      this.locations.push({
        code,
        name,
        contact_number,
        is_active: 1,
        version: 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("UPDATE locations SET name")) {
      const [name, contact_number, code, version] = values;
      const row = this.locations.find(
        (item) => item.code === code && item.version === version,
      );
      if (!row) return [{ affectedRows: 0 }];
      Object.assign(row, { name, contact_number, version: version + 1 });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("UPDATE locations SET is_active")) {
      const [is_active, code, version] = values;
      const row = this.locations.find(
        (item) => item.code === code && item.version === version,
      );
      if (!row) return [{ affectedRows: 0 }];
      Object.assign(row, {
        is_active: Number(is_active),
        version: version + 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT * FROM users WHERE id = ?"))
      return [[...this.users.filter((user) => user.id === values[0])]];
    if (q.startsWith("INSERT INTO users")) {
      const [
        id,
        full_name,
        contact_number,
        username,
        password_hash,
        role,
        assigned_location,
        email,
      ] = values;
      if (this.users.some((user) => user.username === username))
        throw Object.assign(new Error("duplicate username"), {
          code: "ER_DUP_ENTRY",
        });
      const user_number = this.nextUserNumber++;
      this.users.push({
        id,
        user_number,
        full_name,
        contact_number,
        username,
        password_hash,
        role,
        assigned_location,
        email,
        is_active: 1,
        location_active: 1,
      });
      return [{ affectedRows: 1, insertId: user_number }];
    }
    if (q.startsWith("UPDATE users SET full_name")) {
      const [
        full_name,
        contact_number,
        username,
        role,
        assigned_location,
        is_active,
        password_hash,
        email,
        id,
      ] = values;
      const user = this.users.find((row) => row.id === id);
      if (!user) return [{ affectedRows: 0 }];
      Object.assign(user, {
        full_name,
        contact_number,
        username,
        role,
        assigned_location,
        is_active,
        password_hash,
        email,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("UPDATE users SET is_active = 0")) {
      const user = this.users.find((row) => row.id === values[0]);
      if (!user) return [{ affectedRows: 0 }];
      user.is_active = 0;
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("SELECT code, name FROM locations"))
      return [
        this.locations
          .filter((row) => row.is_active)
          .map(({ code, name }) => ({ code, name })),
      ];
    throw new Error(`Unimplemented fake query: ${q}`);
  }
  async getConnection() {
    const snapshot = structuredClone(this.sessions);
    const previousUsers = structuredClone(this.users);
    const previousLocations = structuredClone(this.locations);
    return {
      execute: this.execute.bind(this),
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {
        this.sessions = snapshot;
        this.users = previousUsers;
        this.locations = previousLocations;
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
  db.nextUserNumber = 4;
  db.forceDuplicate = false;
  db.sessions.clear();
  db.locations = [
    {
      code: "LOC-001",
      name: "Polgahawela",
      contact_number: "0376737585",
      is_active: 1,
      version: 1,
    },
    {
      code: "LOC-002",
      name: "Weeraketiya",
      contact_number: "0477587435",
      is_active: 1,
      version: 1,
    },
    {
      code: "LOC-003",
      name: "Wattala",
      contact_number: null,
      is_active: 0,
      version: 1,
    },
  ];
  db.users = [
    {
      id: "U1",
      user_number: 3,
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
    email: "newperson@example.test",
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

const newAccount = (username = "newuser") => ({
  fullName: "New Person",
  contactNumber: "0711111111",
  email: `${username}@example.test`,
  username,
  role: "STORE_MANAGER",
  assignedLocation: "LOC-001",
  password,
  confirmPassword: password,
});

test("login, restored session and user list all return the same display code", async () => {
  const session = await login();
  assert.equal(session.data.user.userCode, "U003");
  assert.equal(session.data.user.id, "U1");
  const me = await request("/auth/me", session);
  assert.equal(me.data.user.userCode, "U003");
  const list = await request("/users", session);
  assert.equal(list.data.users[0].userCode, "U003");
});

test("create returns the database-assigned code immediately and preserves the UUID", async () => {
  const session = await login();
  const created = await request("/users", {
    ...session,
    method: "POST",
    body: newAccount(),
  });
  assert.equal(created.response.status, 201);
  assert.equal(created.data.user.userCode, "U004");
  assert.match(created.data.user.id, /^[a-f0-9-]{36}$/);
  assert.equal(created.data.user.password_hash, undefined);
  const list = await request("/users", session);
  assert.equal(
    list.data.users.find((user) => user.id === created.data.user.id).userCode,
    "U004",
  );
});

test("formatting keeps the entire number beyond three digits", () => {
  for (const [number, expected] of [
    [1, "U001"],
    [3, "U003"],
    [999, "U999"],
    [1000, "U1000"],
    [4294967295, "U4294967295"],
  ]) {
    assert.equal(
      publicUser({ id: "unchanged", user_number: number }).userCode,
      expected,
    );
  }
});

test("missing or invalid numbers do not fabricate a misleading code", () => {
  for (const number of [undefined, null, 0, -1, 1.5, "invalid", 4294967296])
    assert.equal(
      publicUser({ id: "uuid", user_number: number }).userCode,
      null,
    );
});

test("create and update reject client-supplied display codes", async () => {
  const session = await login();
  const created = await request("/users", {
    ...session,
    method: "POST",
    body: { ...newAccount(), userCode: "U003" },
  });
  assert.equal(created.response.status, 400);
  const updated = await request("/users/U1", {
    ...session,
    method: "PUT",
    body: { ...newAccount(), isActive: true, user_number: 100 },
  });
  assert.equal(updated.response.status, 400);
  assert.equal(db.users.length, 1);
});

test("editing a user retains the same code and identity without resetting its password", async () => {
  const session = await login();
  const created = await request("/users", {
    ...session,
    method: "POST",
    body: newAccount(),
  });
  const user = created.data.user;
  const hash = db.users.find((row) => row.id === user.id).password_hash;
  const result = await request(`/users/${user.id}`, {
    ...session,
    method: "PUT",
    body: {
      ...newAccount(),
      fullName: "Changed Name",
      password: "",
      confirmPassword: "",
      isActive: true,
    },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.user.userCode, "U004");
  assert.equal(result.data.user.id, user.id);
  assert.equal(result.data.user.fullName, "Changed Name");
  assert.equal(db.users.find((row) => row.id === user.id).password_hash, hash);
});

test("deactivation and reactivation retain the code, and new users get a different code", async () => {
  const session = await login();
  const first = await request("/users", {
    ...session,
    method: "POST",
    body: newAccount(),
  });
  const id = first.data.user.id;
  const removed = await request(`/users/${id}`, {
    ...session,
    method: "DELETE",
  });
  assert.equal(removed.response.status, 200);
  const second = await request("/users", {
    ...session,
    method: "POST",
    body: newAccount("seconduser"),
  });
  assert.equal(second.data.user.userCode, "U005");
  const restored = await request(`/users/${id}`, {
    ...session,
    method: "PUT",
    body: {
      ...newAccount(),
      password: "",
      confirmPassword: "",
      isActive: true,
    },
  });
  assert.equal(restored.response.status, 200);
  assert.equal(restored.data.user.userCode, "U004");
  assert.equal(restored.data.user.id, id);
});

test("a duplicate username fails without inventing a new display code", async () => {
  const session = await login();
  const result = await request("/users", {
    ...session,
    method: "POST",
    body: newAccount("admin"),
  });
  assert.equal(result.response.status, 409);
  assert.equal(db.users.length, 1);
  assert.equal(result.data.user, undefined);
});

test("non-admin users cannot create, edit or deactivate accounts", async () => {
  for (const role of ["STORE_MANAGER", "PRODUCTION_MANAGER"]) {
    db.users[0].role = role;
    const session = await login();
    for (const [path, method, body] of [
      ["/users", "POST", newAccount()],
      ["/users/U1", "PUT", { ...newAccount(), isActive: true }],
      ["/users/U1", "DELETE", undefined],
    ]) {
      const result = await request(path, { ...session, method, body });
      assert.equal(result.response.status, 403);
    }
  }
});

const locationForm = {
  code: "LOC-005",
  name: "Kandy",
  contactNumber: "0811234567",
};

test("Admin reads active and inactive locations, with the stock guard unavailable by default", async () => {
  const session = await login();
  const result = await request("/locations", session);
  assert.equal(result.response.status, 200);
  assert.equal(result.data.locations.length, 3);
  assert.equal(result.data.locations[2].isActive, false);
  assert.equal(result.data.locations[2].contactNumber, "");
  assert.equal(result.data.deactivationAvailable, false);
});

test("Production Manager reads only the assigned location", async () => {
  db.users[0].role = "PRODUCTION_MANAGER";
  const session = await login();
  const result = await request("/locations", session);
  assert.deepEqual(
    result.data.locations.map((row) => row.code),
    ["LOC-001"],
  );
});

test("Store Manager reads only the active directory for transfer destinations", async () => {
  db.users[0].role = "STORE_MANAGER";
  const session = await login();
  const result = await request("/locations", session);
  assert.deepEqual(
    result.data.locations.map((row) => row.code),
    ["LOC-001", "LOC-002"],
  );
  assert.equal(result.data.deactivationAvailable, false);
});

test("anonymous callers cannot read the location directory", async () => {
  assert.equal((await request("/locations")).response.status, 401);
});

test("Admin creates a normalized location and user-assignment choices contain it", async () => {
  const session = await login();
  const created = await request("/locations", {
    ...session,
    method: "POST",
    body: { ...locationForm, code: " loc-005 ", contactNumber: "081 123 4567" },
  });
  assert.equal(created.response.status, 201);
  assert.deepEqual(created.data.location, {
    code: "LOC-005",
    name: "Kandy",
    contactNumber: "0811234567",
    isActive: true,
    version: 1,
  });
  const choices = await request("/users/locations", session);
  assert.ok(
    choices.data.locations.some(
      (row) => row.code === "LOC-005" && row.name === "Kandy",
    ),
  );
});

test("duplicate location codes, including inactive ones, return a field error", async () => {
  const session = await login();
  const result = await request("/locations", {
    ...session,
    method: "POST",
    body: { ...locationForm, code: "LOC-003" },
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "DUPLICATE_LOCATION");
  assert.ok(result.data.fields.code);
  assert.equal(db.locations.length, 3);
});

test("duplicate location names are rejected case-insensitively", async () => {
  const session = await login();
  const result = await request("/locations", {
    ...session,
    method: "POST",
    body: { ...locationForm, name: "polgahawela" },
  });
  assert.equal(result.response.status, 409);
  assert.ok(result.data.fields.name);
});

test("a DB unique-constraint error does not return the unrelated username error", async () => {
  const session = await login();
  db.forceDuplicate = true;
  const result = await request("/locations", {
    ...session,
    method: "POST",
    body: locationForm,
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "DUPLICATE_LOCATION");
  assert.doesNotMatch(result.data.message, /username/);
});

test("invalid phone/code and unknown status fields cannot create locations", async () => {
  const session = await login();
  for (const body of [
    { ...locationForm, contactNumber: "123" },
    { ...locationForm, code: "';DROP TABLE users;" },
    { ...locationForm, isActive: false },
  ]) {
    assert.equal(
      (await request("/locations", { ...session, method: "POST", body }))
        .response.status,
      400,
    );
  }
  assert.equal(db.locations.length, 3);
});

test("SQL-looking location names remain bound values rather than executable SQL", async () => {
  const session = await login();
  const name = "Kandy'; DROP TABLE users; --";
  const result = await request("/locations", {
    ...session,
    method: "POST",
    body: { ...locationForm, name },
  });
  assert.equal(result.response.status, 201);
  const insert = db.calls.find((call) =>
    call.q.startsWith("INSERT INTO locations"),
  );
  assert.ok(!insert.q.includes(name));
  assert.equal(insert.values[1], name);
  assert.equal(db.users.length, 1);
});

test("editing persists a new name/phone and increments the version", async () => {
  const session = await login();
  const result = await request("/locations/LOC-002", {
    ...session,
    method: "PUT",
    body: {
      name: "Weeraketiya Store",
      contactNumber: "0471111111",
      version: 1,
    },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.location.version, 2);
  const list = await request("/locations", session);
  assert.equal(
    list.data.locations.find((row) => row.code === "LOC-002").contactNumber,
    "0471111111",
  );
  const choices = await request("/users/locations", session);
  assert.equal(
    choices.data.locations.find((row) => row.code === "LOC-002").name,
    "Weeraketiya Store",
  );
});

test("a stale second edit cannot overwrite the first saved edit", async () => {
  const session = await login();
  const body = {
    name: "First saved name",
    contactNumber: "0471111111",
    version: 1,
  };
  assert.equal(
    (await request("/locations/LOC-002", { ...session, method: "PUT", body }))
      .response.status,
    200,
  );
  const stale = await request("/locations/LOC-002", {
    ...session,
    method: "PUT",
    body: { ...body, name: "Stale overwrite" },
  });
  assert.equal(stale.response.status, 409);
  assert.equal(stale.data.code, "LOCATION_CHANGED");
  assert.equal(
    db.locations.find((row) => row.code === "LOC-002").name,
    "First saved name",
  );
});

test("location codes cannot be changed through the edit body", async () => {
  const session = await login();
  const result = await request("/locations/LOC-002", {
    ...session,
    method: "PUT",
    body: {
      name: "Store",
      contactNumber: "0471111111",
      version: 1,
      code: "LOC-999",
    },
  });
  assert.equal(result.response.status, 400);
});

test("nonexistent edit targets return a 404", async () => {
  const session = await login();
  const result = await request("/locations/LOC-999", {
    ...session,
    method: "PUT",
    body: { name: "Store", contactNumber: "0471111111", version: 1 },
  });
  assert.equal(result.response.status, 404);
});

test("location writes require CSRF and the trusted Origin", async () => {
  const session = await login();
  assert.equal(
    (
      await request("/locations", {
        cookie: session.cookie,
        method: "POST",
        body: locationForm,
      })
    ).response.status,
    403,
  );
  assert.equal(
    (
      await request("/locations", {
        ...session,
        requestOrigin: "https://evil.example",
        method: "POST",
        body: locationForm,
      })
    ).response.status,
    403,
  );
});

test("Store and Production managers cannot mutate locations", async () => {
  for (const role of ["STORE_MANAGER", "PRODUCTION_MANAGER"]) {
    db.users[0].role = role;
    const session = await login();
    for (const [path, method, body] of [
      ["/locations", "POST", locationForm],
      [
        "/locations/LOC-002",
        "PUT",
        { name: "Store", contactNumber: "0471111111", version: 1 },
      ],
      ["/locations/LOC-002/status", "PUT", { isActive: false, version: 1 }],
    ])
      assert.equal(
        (await request(path, { ...session, method, body })).response.status,
        403,
      );
  }
});

test("deactivation refuses locations with assigned active users", async () => {
  const session = await login();
  const result = await request("/locations/LOC-001/status", {
    ...session,
    method: "PUT",
    body: { isActive: false, version: 1 },
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "LOCATION_HAS_USERS");
  assert.equal(db.locations[0].is_active, 1);
});

test("deactivation fails closed when server-side stock verification is unavailable", async () => {
  const session = await login();
  const result = await request("/locations/LOC-002/status", {
    ...session,
    method: "PUT",
    body: { isActive: false, version: 1 },
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "STOCK_CHECK_UNAVAILABLE");
  assert.equal(db.locations[1].is_active, 1);
});

test("activation works without a stock verifier and adds the location to user choices", async () => {
  const session = await login();
  const result = await request("/locations/LOC-003/status", {
    ...session,
    method: "PUT",
    body: { isActive: true, version: 1 },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.location.version, 2);
  assert.equal(result.data.location.isActive, true);
  const choices = await request("/users/locations", session);
  assert.ok(choices.data.locations.some((row) => row.code === "LOC-003"));
});

test("a missing/old version cannot change location status", async () => {
  const session = await login();
  assert.equal(
    (
      await request("/locations/LOC-003/status", {
        ...session,
        method: "PUT",
        body: { isActive: true },
      })
    ).response.status,
    400,
  );
  assert.equal(
    (
      await request("/locations/LOC-003/status", {
        ...session,
        method: "PUT",
        body: { isActive: true, version: 2 },
      })
    ).response.status,
    409,
  );
});

test("users cannot be assigned to an inactive location", async () => {
  const session = await login();
  const result = await request("/users", {
    ...session,
    method: "POST",
    body: { ...newAccount(), assignedLocation: "LOC-003" },
  });
  assert.equal(result.response.status, 400);
  assert.ok(result.data.fields.assignedLocation);
});

test("location directory DB failures return a generic 503", async () => {
  const session = await login();
  db.fail = true;
  const result = await request("/locations", session);
  assert.equal(result.response.status, 503);
  assert.doesNotMatch(JSON.stringify(result.data), /sensitive SQL/);
});

test("locations have no hard-delete endpoint", async () => {
  const session = await login();
  const result = await request("/locations/LOC-002", {
    ...session,
    method: "DELETE",
  });
  assert.equal(result.response.status, 404);
  assert.equal(db.locations.length, 3);
});

async function withVerifier(verifier, operation) {
  const custom = createApp(db, config, {
    verifyLocationCanDeactivate: verifier,
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => custom.once("listening", resolve));
  const originalBase = base;
  base = `http://127.0.0.1:${custom.address().port}/api`;
  try {
    await operation();
  } finally {
    base = originalBase;
    await new Promise((resolve) => custom.close(resolve));
  }
}

test("an injected stock verifier can reject deactivation without changing location state", async () => {
  const { ApiError } = await import("../src/errors.js");
  await withVerifier(
    async () => {
      throw new ApiError(
        409,
        "LOCATION_HAS_STOCK",
        "Move the remaining stock first.",
      );
    },
    async () => {
      const session = await login();
      const result = await request("/locations/LOC-002/status", {
        ...session,
        method: "PUT",
        body: { isActive: false, version: 1 },
      });
      assert.equal(result.response.status, 409);
      assert.equal(result.data.code, "LOCATION_HAS_STOCK");
      assert.equal(db.locations[1].is_active, 1);
    },
  );
});

test("stock verification must explicitly return true before deactivation", async () => {
  await withVerifier(
    async () => false,
    async () => {
      const session = await login();
      const result = await request("/locations/LOC-002/status", {
        ...session,
        method: "PUT",
        body: { isActive: false, version: 1 },
      });
      assert.equal(result.response.status, 409);
      assert.equal(db.locations[1].is_active, 1);
    },
  );
});

test("verified deactivation uses the existing transaction connection and retains the location record", async () => {
  await withVerifier(
    async (connection, code) => {
      assert.equal(typeof connection.execute, "function");
      assert.equal(code, "LOC-002");
      return true;
    },
    async () => {
      const session = await login();
      const result = await request("/locations/LOC-002/status", {
        ...session,
        method: "PUT",
        body: { isActive: false, version: 1 },
      });
      assert.equal(result.response.status, 200);
      assert.equal(result.data.location.isActive, false);
      assert.equal(result.data.location.version, 2);
      assert.equal(db.locations.length, 3);
      const choices = await request("/users/locations", session);
      assert.ok(!choices.data.locations.some((row) => row.code === "LOC-002"));
    },
  );
});

test("new users require a valid email address", async () => {
  const session = await login();
  const body = newAccount();
  delete body.email;
  const missing = await request("/users", { ...session, method: "POST", body });
  assert.equal(missing.response.status, 400);
  assert.ok(missing.data.fields.email);
  for (const email of [
    "",
    "invalid",
    "user@",
    "user@example.test\r\nBcc: another@example.test",
    "a".repeat(255) + "@example.test",
  ]) {
    const result = await request("/users", {
      ...session,
      method: "POST",
      body: { ...newAccount(), email },
    });
    assert.equal(result.response.status, 400);
    assert.ok(result.data.fields.email);
  }
});

test("created email addresses are normalized and returned by the user list", async () => {
  const session = await login();
  const result = await request("/users", {
    ...session,
    method: "POST",
    body: { ...newAccount(), email: "  New.User@Example.Test  " },
  });
  assert.equal(result.response.status, 201);
  assert.equal(result.data.user.email, "new.user@example.test");
  const list = await request("/users", session);
  assert.equal(
    list.data.users.find((user) => user.id === result.data.user.id).email,
    "new.user@example.test",
  );
  assert.equal(result.data.user.password_hash, undefined);
});

test("legacy accounts without emails can still sign in", async () => {
  db.users[0].email = null;
  const session = await login();
  assert.equal(session.response.status, 200);
  assert.equal(session.data.user.email, null);
  assert.equal((await request("/auth/me", session)).data.user.email, null);
});

test("editing an email preserves the user's code and existing password", async () => {
  const session = await login();
  const created = await request("/users", {
    ...session,
    method: "POST",
    body: newAccount(),
  });
  const id = created.data.user.id;
  const previousHash = db.users.find((user) => user.id === id).password_hash;
  const result = await request(`/users/${id}`, {
    ...session,
    method: "PUT",
    body: {
      ...newAccount(),
      email: "changed@example.test",
      isActive: true,
      password: "",
      confirmPassword: "",
    },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.user.email, "changed@example.test");
  assert.equal(result.data.user.userCode, created.data.user.userCode);
  assert.equal(
    db.users.find((user) => user.id === id).password_hash,
    previousHash,
  );
});

test("an older update payload omitting email preserves the existing address", async () => {
  const session = await login();
  const created = await request("/users", {
    ...session,
    method: "POST",
    body: newAccount(),
  });
  const body = {
    ...newAccount(),
    fullName: "Edited Name",
    isActive: true,
    password: "",
    confirmPassword: "",
  };
  delete body.email;
  const result = await request(`/users/${created.data.user.id}`, {
    ...session,
    method: "PUT",
    body,
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.user.email, "newuser@example.test");
});

test("editing an Admin's own email keeps the current session valid", async () => {
  const session = await login();
  const previousHash = db.users[0].password_hash;
  const result = await request("/users/U1", {
    ...session,
    method: "PUT",
    body: {
      fullName: "Test Admin",
      contactNumber: "0711111111",
      username: "admin",
      role: "ADMIN",
      assignedLocation: "LOC-001",
      isActive: true,
      email: "admin@example.test",
      password: "",
      confirmPassword: "",
    },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.reauthenticate, false);
  assert.equal(db.users[0].password_hash, previousHash);
  const restored = await request("/auth/me", session);
  assert.equal(restored.response.status, 200);
  assert.equal(restored.data.user.email, "admin@example.test");
});

test("shared notification mailboxes are allowed for different usernames", async () => {
  const session = await login();
  for (const username of ["firstuser", "seconduser"]) {
    const result = await request("/users", {
      ...session,
      method: "POST",
      body: { ...newAccount(username), email: "shared@example.test" },
    });
    assert.equal(result.response.status, 201);
  }
});
