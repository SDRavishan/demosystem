import { test } from "node:test";
import assert from "node:assert/strict";
import { getLowStockRecipients } from "../src/notification-recipients.js";

const row = (
  id,
  email,
  role,
  assigned_location = "LOC-001",
  is_active = 1,
) => ({ id, email, role, assigned_location, is_active });
function fake(rows) {
  return {
    calls: [],
    async execute(sql, values) {
      this.calls.push({ sql, values });
      return [rows];
    },
  };
}
test("alerts target global Admins and both manager roles only at the affected location", async () => {
  const db = fake([
    row("A1", "admin@example.test", "ADMIN", "LOC-002"),
    row("S1", "store1@example.test", "STORE_MANAGER"),
    row("S2", "other-store@example.test", "STORE_MANAGER", "LOC-002"),
    row("P1", "production@example.test", "PRODUCTION_MANAGER"),
    row("P2", "other-production@example.test", "PRODUCTION_MANAGER", "LOC-002"),
    row("A2", "inactive-admin@example.test", "ADMIN", "LOC-001", 0),
    row(
      "P3",
      "inactive-production@example.test",
      "PRODUCTION_MANAGER",
      "LOC-001",
      0,
    ),
    row("S3", "inactive-store@example.test", "STORE_MANAGER", "LOC-001", 0),
  ]);
  assert.deepEqual(await getLowStockRecipients(db, "LOC-001"), [
    "admin@example.test",
    "store1@example.test",
    "production@example.test",
  ]);
});
test("invalid/missing emails are skipped for all three roles", async () => {
  const db = fake([
    row("A1", null, "ADMIN"),
    row("A2", "", "ADMIN"),
    row("A3", "invalid", "ADMIN"),
    row("P1", null, "PRODUCTION_MANAGER"),
    row("P2", "bad\r\nBcc:x@example.test", "PRODUCTION_MANAGER"),
    row("S1", "store@example.test", "STORE_MANAGER"),
    row("P3", "valid-production@example.test", "PRODUCTION_MANAGER"),
  ]);
  assert.deepEqual(await getLowStockRecipients(db, "LOC-001"), [
    "store@example.test",
    "valid-production@example.test",
  ]);
});
test("shared mailbox across all three roles receives one normalized recipient entry", async () => {
  const db = fake([
    row("A1", " Shared@Example.Test ", "ADMIN"),
    row("S1", "shared@example.test", "STORE_MANAGER"),
    row("P1", "SHARED@example.test", "PRODUCTION_MANAGER"),
  ]);
  assert.deepEqual(await getLowStockRecipients(db, "loc-001"), [
    "shared@example.test",
  ]);
});
test("location selection uses a bound parameter and includes both manager roles", async () => {
  const db = fake([]);
  assert.deepEqual(await getLowStockRecipients(db, " loc-002 "), []);
  assert.deepEqual(db.calls[0].values, ["LOC-002"]);
  assert.ok(!db.calls[0].sql.includes("LOC-002"));
  assert.match(
    db.calls[0].sql,
    /role = 'ADMIN' OR \(role IN \('STORE_MANAGER','PRODUCTION_MANAGER'\) AND assigned_location = \?\)/,
  );
});
test("malformed locations are rejected before any recipient query", async () => {
  const db = fake([]);
  for (const code of ["", "' OR 1=1", null])
    await assert.rejects(getLowStockRecipients(db, code), {
      code: "INVALID_LOCATION",
    });
  assert.equal(db.calls.length, 0);
});
test("current Production assignment and active state determine recipients on each lookup", async () => {
  const production = row("P1", "production@example.test", "PRODUCTION_MANAGER");
  const db = fake([production]);
  assert.deepEqual(await getLowStockRecipients(db, "LOC-001"), [
    production.email,
  ]);
  production.assigned_location = "LOC-002";
  assert.deepEqual(await getLowStockRecipients(db, "LOC-001"), []);
  assert.deepEqual(await getLowStockRecipients(db, "LOC-002"), [
    production.email,
  ]);
  production.is_active = 0;
  assert.deepEqual(await getLowStockRecipients(db, "LOC-002"), []);
});
test("Admin eligibility is global even without an assignment; unassigned managers and unknown roles are excluded", async () => {
  const db = fake([
    row("A1", "global@example.test", "ADMIN", null),
    row("S1", "store@example.test", "STORE_MANAGER", null),
    row("P1", "production@example.test", "PRODUCTION_MANAGER", null),
    row("X1", "unknown@example.test", "OTHER"),
  ]);
  assert.deepEqual(await getLowStockRecipients(db, "LOC-001"), [
    "global@example.test",
  ]);
});
