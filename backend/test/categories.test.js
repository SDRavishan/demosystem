import { test, before, beforeEach, after } from "node:test";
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
const { ApiError } = await import("../src/errors.js");
const { pool } = await import("../src/db.js");
const origin = "http://localhost:5173";
const password = "A long category test password";
const config = {
  origin,
  production: false,
  cookieName: "sumithra_sid",
  trustProxyHops: 0,
};

class CategoryDatabase {
  constructor() {
    this.users = [];
    this.sessions = new Map();
    this.categories = [];
    this.materials = [];
    this.calls = [];
    this.fail = false;
    this.forceDuplicate = false;
    this.foreignKeyBlocked = false;
    this.locationActive = 1;
    this.revokeAtLock = false;
  }
  async execute(sql, parameters = []) {
    if (this.fail)
      throw Object.assign(new Error("secret SQL details"), {
        code: "ECONNREFUSED",
      });
    const q = sql.replace(/\s+/g, " ").trim();
    this.calls.push({ q, parameters });
    if (q.includes("WHERE u.username = ?"))
      return [this.users.filter((row) => row.username === parameters[0])];
    if (q.includes("FROM users WHERE id = ? FOR SHARE"))
      return [this.users.filter((row) => row.id === parameters[0])];
    if (q.startsWith("SELECT is_active FROM locations"))
      return [[{ is_active: this.locationActive }]];
    if (q.startsWith("INSERT INTO auth_sessions")) {
      const [token_hash, user_id, csrf_token, remember_me] = parameters;
      this.sessions.set(token_hash, {
        token_hash,
        user_id,
        csrf_token,
        remember_me,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.includes("FROM auth_sessions s")) {
      const session = this.sessions.get(parameters[0]);
      const user = this.users.find((row) => row.id === session?.user_id);
      return [session && user?.is_active ? [{ ...user, ...session }] : []];
    }
    if (q.startsWith("UPDATE auth_sessions")) return [{ affectedRows: 1 }];
    if (q.startsWith("SELECT id FROM users WHERE role = 'ADMIN'"))
      return [
        this.users.filter((row) => row.is_active && row.role === "ADMIN"),
      ];
    if (q.startsWith("SELECT id, role, is_active, assigned_location")) {
      if (this.revokeAtLock) this.users[0].role = "PRODUCTION_MANAGER";
      return [this.users.filter((row) => row.id === parameters[0])];
    }
    if (q.startsWith("SELECT code FROM categories")) {
      const rows = q.includes("WHERE name = ?")
        ? this.categories.filter(
            (row) =>
              row.name.toLowerCase() === parameters[0].toLowerCase() &&
              row.code !== parameters[1],
          )
        : this.categories.filter((row) => row.code === parameters[0]);
      return [structuredClone(rows)];
    }
    if (q.startsWith("SELECT code, name, default_unit")) {
      return [
        structuredClone(
          q.includes("WHERE code = ?")
            ? this.categories.filter((row) => row.code === parameters[0])
            : this.categories,
        ),
      ];
    }
    if (q.startsWith("INSERT INTO categories")) {
      const [code, name, default_unit, description] = parameters;
      if (
        this.forceDuplicate ||
        this.categories.some(
          (row) =>
            row.code === code || row.name.toLowerCase() === name.toLowerCase(),
        )
      )
        throw Object.assign(new Error("duplicate category"), {
          code: "ER_DUP_ENTRY",
        });
      this.categories.push({
        code,
        name,
        default_unit,
        description,
        version: 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("UPDATE categories SET name")) {
      const [name, default_unit, description, code, version] = parameters;
      const row = this.categories.find(
        (item) => item.code === code && item.version === version,
      );
      if (!row) return [{ affectedRows: 0 }];
      Object.assign(row, {
        name,
        default_unit,
        description,
        version: version + 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("DELETE FROM categories")) {
      if (this.foreignKeyBlocked)
        throw Object.assign(new Error("FK private details"), {
          code: "ER_ROW_IS_REFERENCED_2",
        });
      const previous = this.categories.length;
      this.categories = this.categories.filter(
        (row) => !(row.code === parameters[0] && row.version === parameters[1]),
      );
      return [{ affectedRows: previous - this.categories.length }];
    }
    if (q.startsWith("SELECT code FROM materials WHERE category_code"))
      return [
        this.materials
          .filter((row) => row.category_code === parameters[0])
          .slice(0, 1),
      ];
    throw new Error(`Unexpected mock query ${q}`);
  }
  async getConnection() {
    const snapshot = structuredClone(this.categories);
    return {
      execute: this.execute.bind(this),
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {
        this.categories = snapshot;
      },
      release() {},
      destroy() {},
    };
  }
}
const db = new CategoryDatabase();
let server, base, hash;
before(async () => {
  hash = await bcrypt.hash(password, 4);
  server = createApp(db, config).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});
beforeEach(() => {
  db.calls = [];
  db.categories = [];
  db.materials = [];
  db.sessions.clear();
  db.fail = db.forceDuplicate = db.foreignKeyBlocked = db.revokeAtLock = false;
  db.locationActive = 1;
  db.users = [
    {
      id: "admin-test",
      user_number: 1,
      full_name: "Test Admin",
      username: "admin",
      password_hash: hash,
      role: "ADMIN",
      is_active: 1,
      assigned_location: "LOC-001",
      location_active: 1,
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
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, data: await response.json() };
}
async function login() {
  const result = await request("/auth/login", {
    method: "POST",
    body: { username: "admin", password },
  });
  assert.equal(result.response.status, 200);
  return {
    cookie: result.response.headers.get("set-cookie").split(";")[0],
    csrf: result.data.csrfToken,
  };
}
const form = {
  code: "C001",
  name: "Fabric",
  defaultUnit: "m",
  description: "Material category",
};
async function create(session, overrides = {}) {
  return request("/categories", {
    ...session,
    method: "POST",
    body: { ...form, ...overrides },
  });
}
async function customVerifier(verifier, operation) {
  const custom = createApp(db, config, {
    verifyCategoryCanDelete: verifier,
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => custom.once("listening", resolve));
  const previousBase = base;
  base = `http://127.0.0.1:${custom.address().port}/api`;
  try {
    await operation();
  } finally {
    base = previousBase;
    await new Promise((resolve) => custom.close(resolve));
  }
}

test("an empty DB returns an empty category catalog without demo fallback", async () => {
  const result = await request("/categories", await login());
  assert.equal(result.response.status, 200);
  assert.deepEqual(result.data.categories, []);
  assert.deepEqual(result.data.units, ["m", "pcs", "rolls", "kg", "litres"]);
  assert.equal(result.data.deletionAvailable, true);
});
test("anonymous users cannot read categories", async () => {
  assert.equal((await request("/categories")).response.status, 401);
});
test("Admin creates a category that persists through subsequent reads", async () => {
  const session = await login();
  const result = await create(session, {
    code: " c001 ",
    name: " Fabric ",
    description: " Details ",
  });
  assert.equal(result.response.status, 201);
  assert.deepEqual(result.data.category, {
    ...form,
    description: "Details",
    version: 1,
  });
  const list = await request("/categories", session);
  assert.deepEqual(list.data.categories, [result.data.category]);
});
test("Store Manager can create and edit the shared category catalog", async () => {
  db.users[0].role = "STORE_MANAGER";
  const session = await login();
  assert.equal((await create(session)).response.status, 201);
  const result = await request("/categories/C001", {
    ...session,
    method: "PUT",
    body: {
      name: "Woven Fabric",
      defaultUnit: "m",
      description: "",
      version: 1,
    },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.category.version, 2);
});
test("Production Manager may read catalog metadata but cannot write", async () => {
  db.users[0].role = "PRODUCTION_MANAGER";
  const session = await login();
  assert.equal((await request("/categories", session)).response.status, 200);
  for (const [path, method, body] of [
    ["/categories", "POST", form],
    ["/categories/C001", "PUT", { name: "New", defaultUnit: "m", version: 1 }],
    ["/categories/C001", "DELETE", { version: 1 }],
  ])
    assert.equal(
      (await request(path, { ...session, method, body })).response.status,
      403,
    );
});
test("duplicate codes and names return useful field errors", async () => {
  const session = await login();
  await create(session);
  const code = await create(session, { name: "Another category" });
  assert.equal(code.response.status, 409);
  assert.ok(code.data.fields.code);
  const name = await create(session, { code: "C002", name: "fabric" });
  assert.equal(name.response.status, 409);
  assert.ok(name.data.fields.name);
  assert.equal(db.categories.length, 1);
});
test("a DB uniqueness error is mapped to category-specific errors", async () => {
  const session = await login();
  db.forceDuplicate = true;
  const result = await create(session);
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "DUPLICATE_CATEGORY");
  assert.doesNotMatch(result.data.message, /username/);
});
test("unit, code, length and unknown-field validation happen before writes", async () => {
  const session = await login();
  for (const overrides of [
    { defaultUnit: "invalid" },
    { code: "' OR 1=1" },
    { name: " " },
    { name: "A".repeat(121) },
    { description: "x".repeat(501) },
    { role: "ADMIN" },
  ])
    assert.equal((await create(session, overrides)).response.status, 400);
  assert.equal(db.categories.length, 0);
});
test("an omitted optional description is stored as an empty string", async () => {
  const session = await login();
  const { description, ...body } = form;
  assert.ok(description);
  const result = await request("/categories", {
    ...session,
    method: "POST",
    body,
  });
  assert.equal(result.response.status, 201);
  assert.equal(result.data.category.description, "");
});
test("SQL-looking names stay prepared statement values", async () => {
  const session = await login();
  const name = "Fabric'; DROP TABLE users; --";
  const result = await create(session, { name });
  assert.equal(result.response.status, 201);
  const call = db.calls.find((item) =>
    item.q.startsWith("INSERT INTO categories"),
  );
  assert.ok(!call.q.includes(name));
  assert.equal(call.parameters[1], name);
});
test("edit changes metadata and increments the version", async () => {
  const session = await login();
  await create(session);
  const result = await request("/categories/C001", {
    ...session,
    method: "PUT",
    body: {
      name: "Fabric Updated",
      defaultUnit: "kg",
      description: "Updated",
      version: 1,
    },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.category.version, 2);
  assert.equal(result.data.category.defaultUnit, "kg");
  assert.ok(!db.calls.some((call) => call.q.startsWith("UPDATE materials")));
});
test("an old form cannot overwrite a newer category edit", async () => {
  const session = await login();
  await create(session);
  const body = { name: "Saved first", defaultUnit: "m", version: 1 };
  await request("/categories/C001", { ...session, method: "PUT", body });
  const stale = await request("/categories/C001", {
    ...session,
    method: "PUT",
    body: { ...body, name: "Old form" },
  });
  assert.equal(stale.response.status, 409);
  assert.equal(stale.data.code, "CATEGORY_CHANGED");
  assert.equal(db.categories[0].name, "Saved first");
});
test("edit cannot change the code and missing categories return 404", async () => {
  const session = await login();
  const body = { name: "Fabric", defaultUnit: "m", version: 1 };
  assert.equal(
    (
      await request("/categories/C001", {
        ...session,
        method: "PUT",
        body: { ...body, code: "C002" },
      })
    ).response.status,
    400,
  );
  assert.equal(
    (await request("/categories/C001", { ...session, method: "PUT", body }))
      .response.status,
    404,
  );
});
test("category writes require CSRF and trusted Origin", async () => {
  const session = await login();
  assert.equal(
    (
      await request("/categories", {
        cookie: session.cookie,
        method: "POST",
        body: form,
      })
    ).response.status,
    403,
  );
  assert.equal(
    (
      await request("/categories", {
        ...session,
        requestOrigin: "https://evil.example",
        method: "POST",
        body: form,
      })
    ).response.status,
    403,
  );
});
test("writer permissions are rechecked in the transaction", async () => {
  const session = await login();
  db.revokeAtLock = true;
  assert.equal((await create(session)).response.status, 403);
  assert.equal(db.categories.length, 0);
});
test("a Store writer must still have an active assigned location", async () => {
  db.users[0].role = "STORE_MANAGER";
  const session = await login();
  db.locationActive = 0;
  assert.equal((await create(session)).response.status, 403);
});
test("an explicitly missing usage verifier refuses category deletion", async () => {
  await customVerifier(null, async () => {
    const session = await login();
    await create(session);
    const result = await request("/categories/C001", {
      ...session,
      method: "DELETE",
      body: { version: 1 },
    });
    assert.equal(result.response.status, 409);
    assert.equal(result.data.code, "CATEGORY_USAGE_UNAVAILABLE");
    assert.equal(db.categories.length, 1);
  });
});
test("the usage verifier can block a category that materials reference", async () => {
  await customVerifier(
    async () => {
      throw new ApiError(409, "CATEGORY_IN_USE", "Category is used.");
    },
    async () => {
      const session = await login();
      await create(session);
      const result = await request("/categories/C001", {
        ...session,
        method: "DELETE",
        body: { version: 1 },
      });
      assert.equal(result.response.status, 409);
      assert.equal(result.data.code, "CATEGORY_IN_USE");
      assert.equal(db.categories.length, 1);
    },
  );
});
test("a false usage-verifier result does not permit deletion", async () => {
  await customVerifier(
    async () => false,
    async () => {
      const session = await login();
      await create(session);
      assert.equal(
        (
          await request("/categories/C001", {
            ...session,
            method: "DELETE",
            body: { version: 1 },
          })
        ).response.status,
        409,
      );
      assert.equal(db.categories.length, 1);
    },
  );
});
test("verified deletion uses the same transaction connection and removes the row", async () => {
  await customVerifier(
    async (connection, code) => {
      assert.equal(typeof connection.execute, "function");
      assert.equal(code, "C001");
      return true;
    },
    async () => {
      const session = await login();
      await create(session);
      const result = await request("/categories/C001", {
        ...session,
        method: "DELETE",
        body: { version: 1 },
      });
      assert.equal(result.response.status, 200);
      assert.equal(db.categories.length, 0);
    },
  );
});
test("a foreign-key rejection remains a category-in-use response", async () => {
  await customVerifier(
    async () => true,
    async () => {
      const session = await login();
      await create(session);
      db.foreignKeyBlocked = true;
      const result = await request("/categories/C001", {
        ...session,
        method: "DELETE",
        body: { version: 1 },
      });
      assert.equal(result.response.status, 409);
      assert.equal(result.data.code, "CATEGORY_IN_USE");
      assert.equal(db.categories.length, 1);
    },
  );
});
test("delete requires the current version and CSRF token", async () => {
  const session = await login();
  await create(session);
  assert.equal(
    (
      await request("/categories/C001", {
        cookie: session.cookie,
        method: "DELETE",
        body: { version: 1 },
      })
    ).response.status,
    403,
  );
  assert.equal(
    (
      await request("/categories/C001", {
        ...session,
        method: "DELETE",
        body: {},
      })
    ).response.status,
    400,
  );
  assert.equal(
    (
      await request("/categories/C001", {
        ...session,
        method: "DELETE",
        body: { version: 2 },
      })
    ).response.status,
    409,
  );
});
test("DB failure returns a generic 503 without query details", async () => {
  const session = await login();
  db.fail = true;
  const result = await request("/categories", session);
  assert.equal(result.response.status, 503);
  assert.doesNotMatch(JSON.stringify(result.data), /secret SQL/);
});
