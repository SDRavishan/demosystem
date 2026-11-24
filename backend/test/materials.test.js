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
      if (this.materials.some((row) => row.category_code === parameters[0]))
        throw Object.assign(new Error("FK protected"), {
          code: "ER_ROW_IS_REFERENCED_2",
        });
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
    if (q.startsWith("SELECT code, default_unit FROM categories"))
      return [this.categories.filter((row) => row.code === parameters[0])];
    if (q.startsWith("SELECT code, unit, version FROM materials"))
      return [
        structuredClone(
          this.materials.filter((row) => row.code === parameters[0]),
        ),
      ];
    if (q.startsWith("SELECT m.code, m.name, m.category_code")) {
      const rows = q.includes("WHERE m.code = ?")
        ? this.materials.filter((row) => row.code === parameters[0])
        : this.materials;
      return [
        rows
          .filter((row) =>
            this.categories.some((cat) => cat.code === row.category_code),
          )
          .map((row) => ({
            ...structuredClone(row),
            category_name: this.categories.find(
              (cat) => cat.code === row.category_code,
            ).name,
          })),
      ];
    }
    if (q.startsWith("INSERT INTO materials")) {
      const [code, name, category_code, unit, minimum_stock] = parameters;
      if (
        this.forceMaterialDuplicate ||
        this.materials.some((row) => row.code === code)
      )
        throw Object.assign(new Error("duplicate code"), {
          code: "ER_DUP_ENTRY",
        });
      this.materials.push({
        code,
        name,
        category_code,
        unit,
        minimum_stock: String(minimum_stock),
        version: 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("UPDATE materials SET name")) {
      const [name, category_code, minimum_stock, code, version] = parameters;
      const row = this.materials.find(
        (item) => item.code === code && item.version === version,
      );
      if (!row) return [{ affectedRows: 0 }];
      Object.assign(row, {
        name,
        category_code,
        minimum_stock: String(minimum_stock),
        version: version + 1,
      });
      return [{ affectedRows: 1 }];
    }
    if (q.startsWith("DELETE FROM materials")) {
      if (this.forceReferencedMaterial)
        throw Object.assign(new Error("stock FK"), {
          code: "ER_ROW_IS_REFERENCED_2",
        });
      const old = this.materials.length;
      this.materials = this.materials.filter(
        (row) => !(row.code === parameters[0] && row.version === parameters[1]),
      );
      return [{ affectedRows: old - this.materials.length }];
    }
    throw new Error(`Unexpected mock query ${q}`);
  }
  async getConnection() {
    const snapshot = structuredClone(this.categories);
    const previousMaterials = structuredClone(this.materials);
    return {
      execute: this.execute.bind(this),
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {
        this.categories = snapshot;
        this.materials = previousMaterials;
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
  db.forceMaterialDuplicate = false;
  db.forceReferencedMaterial = false;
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

const categoryForm = {
  code: "C001",
  name: "Fabric",
  defaultUnit: "m",
  description: "",
};
const materialForm = {
  code: "M001",
  name: "Cotton Fabric",
  categoryCode: "C001",
  unit: "m",
  minimumStock: 150,
};
async function category(session, overrides = {}) {
  const result = await request("/categories", {
    ...session,
    method: "POST",
    body: { ...categoryForm, ...overrides },
  });
  assert.equal(result.response.status, 201);
  return result;
}
async function material(session, overrides = {}) {
  return request("/materials", {
    ...session,
    method: "POST",
    body: { ...materialForm, ...overrides },
  });
}
async function withMaterialVerifier(verifier, operation) {
  const custom = createApp(db, config, {
    verifyMaterialCanDelete: verifier,
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => custom.once("listening", resolve));
  const oldBase = base;
  base = `http://127.0.0.1:${custom.address().port}/api`;
  try {
    await operation();
  } finally {
    base = oldBase;
    await new Promise((resolve) => custom.close(resolve));
  }
}

test("an empty materials table returns no demo material records", async () => {
  const session = await login();
  const result = await request("/materials", session);
  assert.equal(result.response.status, 200);
  assert.deepEqual(result.data.materials, []);
  assert.equal(result.data.deletionAvailable, false);
});
test("anonymous callers cannot read the material catalog", async () => {
  assert.equal((await request("/materials")).response.status, 401);
});
test("Admin creates a material with a category-code relationship and reads it back", async () => {
  const session = await login();
  await category(session);
  const result = await material(session, {
    code: " m001 ",
    name: " Cotton Fabric ",
  });
  assert.equal(result.response.status, 201);
  assert.deepEqual(result.data.material, {
    ...materialForm,
    category: "Fabric",
    version: 1,
    isActive: true,
  });
  const list = await request("/materials", session);
  assert.deepEqual(list.data.materials, [result.data.material]);
});
test("Store Manager can create and edit shared materials", async () => {
  db.users[0].role = "STORE_MANAGER";
  const session = await login();
  await category(session);
  assert.equal((await material(session)).response.status, 201);
  const result = await request("/materials/M001", {
    ...session,
    method: "PUT",
    body: { ...materialForm, code: undefined, name: "Changed", version: 1 },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.material.name, "Changed");
  assert.equal(result.data.material.version, 2);
});
test("Production Manager may read metadata but cannot mutate materials", async () => {
  db.users[0].role = "PRODUCTION_MANAGER";
  const session = await login();
  assert.equal((await request("/materials", session)).response.status, 200);
  for (const [path, method, body] of [
    ["/materials", "POST", materialForm],
    ["/materials/M001", "PUT", { ...materialForm, version: 1 }],
    ["/materials/M001", "DELETE", { version: 1 }],
  ])
    assert.equal(
      (await request(path, { ...session, method, body })).response.status,
      403,
    );
});
test("new materials must reference an existing category", async () => {
  const session = await login();
  const result = await material(session);
  assert.equal(result.response.status, 400);
  assert.ok(result.data.fields.categoryCode);
  assert.equal(db.materials.length, 0);
});
test("duplicate codes return material-specific errors", async () => {
  const session = await login();
  await category(session);
  await material(session);
  const result = await material(session);
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "DUPLICATE_MATERIAL");
  assert.ok(result.data.fields.code);
});
test("same names with different codes remain permitted, matching the existing UI", async () => {
  const session = await login();
  await category(session);
  await material(session);
  assert.equal(
    (await material(session, { code: "M002" })).response.status,
    201,
  );
});
test("invalid thresholds, codes, units and extra fields are rejected", async () => {
  const session = await login();
  await category(session);
  for (const overrides of [
    { minimumStock: 0 },
    { minimumStock: -1 },
    { minimumStock: 1.2345 },
    { minimumStock: 1000000000 },
    { minimumStock: "150" },
    { code: "' OR 1=1" },
    { unit: "invalid" },
    { name: " " },
    { name: "A".repeat(121) },
    { role: "ADMIN" },
  ])
    assert.equal((await material(session, overrides)).response.status, 400);
  assert.equal(db.materials.length, 0);
});
test("minimum stock supports the documented three-decimal range", async () => {
  const session = await login();
  await category(session);
  for (const [index, minimumStock] of [
    0.001, 1.25, 150, 999999999.999,
  ].entries()) {
    const result = await material(session, {
      code: `MAT-${index}`,
      minimumStock,
    });
    assert.equal(result.response.status, 201);
    assert.equal(result.data.material.minimumStock, minimumStock);
  }
});
test("a stale or forged category unit cannot silently change a new material unit", async () => {
  const session = await login();
  await category(session);
  const result = await material(session, { unit: "kg" });
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "CATEGORY_CHANGED");
  assert.equal(db.materials.length, 0);
});
test("SQL-looking material names are bound values", async () => {
  const session = await login();
  await category(session);
  const name = "Fabric'; DROP TABLE users; --";
  assert.equal((await material(session, { name })).response.status, 201);
  const insert = db.calls.find((call) =>
    call.q.startsWith("INSERT INTO materials"),
  );
  assert.ok(!insert.q.includes(name));
  assert.equal(insert.parameters[1], name);
});
test("renaming a category updates the material label without changing its code or unit", async () => {
  const session = await login();
  await category(session);
  await material(session);
  await request("/categories/C001", {
    ...session,
    method: "PUT",
    body: {
      name: "Woven Fabric",
      defaultUnit: "kg",
      description: "",
      version: 1,
    },
  });
  const list = await request("/materials", session);
  assert.equal(list.data.materials[0].category, "Woven Fabric");
  assert.equal(list.data.materials[0].categoryCode, "C001");
  assert.equal(list.data.materials[0].unit, "m");
  assert.equal(list.data.materials[0].minimumStock, 150);
});
test("category deletion is enabled and actually works for an unused category", async () => {
  const session = await login();
  await category(session);
  const catalog = await request("/categories", session);
  assert.equal(catalog.data.deletionAvailable, true);
  const result = await request("/categories/C001", {
    ...session,
    method: "DELETE",
    body: { version: 1 },
  });
  assert.equal(result.response.status, 200);
  assert.equal(db.categories.length, 0);
});
test("category deletion refuses a category used by a saved material", async () => {
  const session = await login();
  await category(session);
  await material(session);
  const result = await request("/categories/C001", {
    ...session,
    method: "DELETE",
    body: { version: 1 },
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "CATEGORY_IN_USE");
  assert.equal(db.categories.length, 1);
  assert.equal(db.materials.length, 1);
});
test("a material can be reassigned, after which its old unused category can be deleted", async () => {
  const session = await login();
  await category(session);
  await category(session, {
    code: "C002",
    name: "Thread",
    defaultUnit: "rolls",
  });
  await material(session);
  const reassigned = await request("/materials/M001", {
    ...session,
    method: "PUT",
    body: {
      ...materialForm,
      code: undefined,
      categoryCode: "C002",
      version: 1,
    },
  });
  assert.equal(reassigned.response.status, 200);
  assert.equal(reassigned.data.material.unit, "m");
  assert.equal(reassigned.data.material.category, "Thread");
  assert.equal(
    (
      await request("/categories/C001", {
        ...session,
        method: "DELETE",
        body: { version: 1 },
      })
    ).response.status,
    200,
  );
});
test("a stale material edit cannot overwrite newer metadata", async () => {
  const session = await login();
  await category(session);
  await material(session);
  const body = {
    ...materialForm,
    code: undefined,
    name: "First saved",
    minimumStock: 125.5,
    version: 1,
  };
  assert.equal(
    (await request("/materials/M001", { ...session, method: "PUT", body }))
      .response.status,
    200,
  );
  const result = await request("/materials/M001", {
    ...session,
    method: "PUT",
    body: { ...body, name: "Stale overwrite" },
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "MATERIAL_CHANGED");
  assert.equal(db.materials[0].name, "First saved");
});
test("existing material units cannot be changed by an edited request", async () => {
  const session = await login();
  await category(session);
  await material(session);
  const result = await request("/materials/M001", {
    ...session,
    method: "PUT",
    body: { ...materialForm, code: undefined, unit: "kg", version: 1 },
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "UNIT_CHANGE_REJECTED");
  assert.equal(db.materials[0].unit, "m");
});
test("editing a name still works after the category default unit changed", async () => {
  const session = await login();
  await category(session);
  await material(session);
  await request("/categories/C001", {
    ...session,
    method: "PUT",
    body: { name: "Fabric", defaultUnit: "kg", description: "", version: 1 },
  });
  const result = await request("/materials/M001", {
    ...session,
    method: "PUT",
    body: { ...materialForm, code: undefined, name: "New name", version: 1 },
  });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.material.unit, "m");
});
test("material code changes and missing edit targets are rejected", async () => {
  const session = await login();
  await category(session);
  const body = { ...materialForm, version: 1 };
  assert.equal(
    (await request("/materials/M001", { ...session, method: "PUT", body }))
      .response.status,
    400,
  );
  delete body.code;
  assert.equal(
    (await request("/materials/M001", { ...session, method: "PUT", body }))
      .response.status,
    404,
  );
});
test("material writes require CSRF and trusted Origin", async () => {
  const session = await login();
  assert.equal(
    (
      await request("/materials", {
        cookie: session.cookie,
        method: "POST",
        body: materialForm,
      })
    ).response.status,
    403,
  );
  assert.equal(
    (
      await request("/materials", {
        ...session,
        requestOrigin: "https://evil.example",
        method: "POST",
        body: materialForm,
      })
    ).response.status,
    403,
  );
});
test("writer permission is checked again inside a material transaction", async () => {
  const session = await login();
  await category(session);
  db.revokeAtLock = true;
  assert.equal((await material(session)).response.status, 403);
  assert.equal(db.materials.length, 0);
});
test("a Store writer with an inactive assigned location cannot save a material", async () => {
  db.users[0].role = "STORE_MANAGER";
  const session = await login();
  await category(session);
  db.locationActive = 0;
  assert.equal((await material(session)).response.status, 403);
});
test("material deletion refuses unverifiable stock/history usage", async () => {
  const session = await login();
  await category(session);
  await material(session);
  const result = await request("/materials/M001", {
    ...session,
    method: "DELETE",
    body: { version: 1 },
  });
  assert.equal(result.response.status, 409);
  assert.equal(result.data.code, "MATERIAL_USAGE_UNAVAILABLE");
  assert.equal(db.materials.length, 1);
});
test("a false stock/history verifier cannot permit material deletion", async () => {
  await withMaterialVerifier(
    async () => false,
    async () => {
      const session = await login();
      await category(session);
      await material(session);
      assert.equal(
        (
          await request("/materials/M001", {
            ...session,
            method: "DELETE",
            body: { version: 1 },
          })
        ).response.status,
        409,
      );
      assert.equal(db.materials.length, 1);
    },
  );
});
test("a stock/history verifier can explicitly block an in-use material", async () => {
  await withMaterialVerifier(
    async () => {
      throw new ApiError(409, "MATERIAL_IN_USE", "Material has stock history.");
    },
    async () => {
      const session = await login();
      await category(session);
      await material(session);
      const result = await request("/materials/M001", {
        ...session,
        method: "DELETE",
        body: { version: 1 },
      });
      assert.equal(result.response.status, 409);
      assert.equal(result.data.code, "MATERIAL_IN_USE");
      assert.equal(db.materials.length, 1);
    },
  );
});
test("verified deletion uses the transaction connection and removes the material", async () => {
  await withMaterialVerifier(
    async (connection, code) => {
      assert.equal(typeof connection.execute, "function");
      assert.equal(code, "M001");
      return true;
    },
    async () => {
      const session = await login();
      await category(session);
      await material(session);
      assert.equal(
        (
          await request("/materials/M001", {
            ...session,
            method: "DELETE",
            body: { version: 1 },
          })
        ).response.status,
        200,
      );
      assert.equal(db.materials.length, 0);
    },
  );
});
test("a stock/history foreign-key error keeps the material and returns a conflict", async () => {
  await withMaterialVerifier(
    async () => true,
    async () => {
      const session = await login();
      await category(session);
      await material(session);
      db.forceReferencedMaterial = true;
      const result = await request("/materials/M001", {
        ...session,
        method: "DELETE",
        body: { version: 1 },
      });
      assert.equal(result.response.status, 409);
      assert.equal(result.data.code, "MATERIAL_IN_USE");
      assert.equal(db.materials.length, 1);
    },
  );
});
test("DB failures do not leak material queries or credentials", async () => {
  const session = await login();
  db.fail = true;
  const result = await request("/materials", session);
  assert.equal(result.response.status, 503);
  assert.doesNotMatch(JSON.stringify(result.data), /secret SQL/);
});
