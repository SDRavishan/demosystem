import { test } from "node:test";
import assert from "node:assert/strict";
import {
  pendingKey,
  persistBeforeSend,
  readPending,
  sameMovement,
  isDefinitiveRejection,
} from "../../src/services/stock-request-state.js";
const user = { id: "store-test", assignedLocation: "LOC-001" };
const intent = {
  body: {
    requestId: "769bdde8-3589-4b7e-9725-4d7ba14797fc",
    type: "STOCK_OUT",
    locationCode: "LOC-001",
    materialCode: "M001",
    quantity: 2,
    date: "2026-11-24",
    notes: "",
  },
  uncertain: true,
};
test("pending key separates accounts and locations", () => {
  assert.notEqual(pendingKey(user), pendingKey({ ...user, id: "other" }));
  assert.notEqual(
    pendingKey(user),
    pendingKey({ ...user, assignedLocation: "LOC-002" }),
  );
});
test("an empty tab has no unresolved intent", () =>
  assert.equal(readPending({ getItem: () => null }, user), null));
test("reload recovers the original request UUID and details", () => {
  const recovered = readPending(
    { getItem: () => JSON.stringify(intent) },
    user,
  );
  assert.deepEqual(recovered, intent);
});
test("corrupt and cross-location intents fail closed", () => {
  for (const raw of [
    "not JSON",
    "{}",
    JSON.stringify({
      ...intent,
      body: { ...intent.body, locationCode: "LOC-002" },
    }),
  ])
    assert.throws(() => readPending({ getItem: () => raw }, user));
});
test("a pending intent can only be reused for the same material/date/quantity/type/notes", () => {
  assert.equal(
    sameMovement(intent.body, { ...intent.body, requestId: "another" }),
    true,
  );
  for (const [key, value] of [
    ["materialCode", "M002"],
    ["date", "2026-11-23"],
    ["quantity", 3],
    ["type", "STOCK_IN"],
    ["notes", "changed"],
    ["locationCode", "LOC-002"],
  ])
    assert.equal(
      sameMovement(intent.body, { ...intent.body, [key]: value }),
      false,
    );
});
test("network/timeout/5xx and malformed success responses preserve uncertain intent", () => {
  for (const status of [0, 200, 408, 429, 500, 503])
    assert.equal(isDefinitiveRejection({ status }, intent), false);
});
test("auth/CSRF failures cannot settle an earlier ambiguous commit", () => {
  for (const status of [401, 403])
    assert.equal(isDefinitiveRejection({ status }, intent), false);
  assert.equal(
    isDefinitiveRejection({ status: 400 }, { ...intent, uncertain: false }),
    true,
  );
});
test("known transactional rejection settles an unchanged same-ID retry", () => {
  for (const code of [
    "INSUFFICIENT_STOCK",
    "STOCK_LIMIT",
    "STOCK_VERSION_LIMIT",
  ])
    assert.equal(isDefinitiveRejection({ status: 409, code }, intent), true);
  assert.equal(
    isDefinitiveRejection(
      { status: 409, code: "IDEMPOTENCY_CONFLICT" },
      { ...intent, uncertain: false },
    ),
    false,
  );
});

// Simulate a reload after dispatch, before any response/catch can update state.
test("an in-flight intent is already marked uncertain before a response arrives", () => {
  const saved = new Map();
  const storage = {
    setItem: (key, value) => saved.set(key, value),
    getItem: (key) => saved.get(key) ?? null,
  };
  persistBeforeSend(storage, user, { ...intent, uncertain: false });
  const afterReload = readPending(storage, user);
  assert.equal(afterReload.uncertain, true);
  assert.equal(afterReload.body.requestId, intent.body.requestId);
  assert.equal(isDefinitiveRejection({ status: 403 }, afterReload), false);
});
