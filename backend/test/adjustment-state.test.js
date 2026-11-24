import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adjustmentPendingKey,
  readAdjustmentPending,
  persistAdjustmentPending,
  sameAdjustmentOperation,
  adjustmentRejectionIsFinal,
  isConfirmedAdjustmentResult,
} from "../../src/services/adjustment-state.js";
const store = {
    id: "store",
    role: "STORE_MANAGER",
    assignedLocation: "LOC-001",
  },
  admin = { id: "admin", role: "ADMIN", assignedLocation: "LOC-003" };
const pending = {
  kind: "SUBMIT",
  uncertain: false,
  body: {
    requestId: "00d17fc3-86ac-4c0e-9121-8c60377b9ce3",
    locationCode: "LOC-001",
    materialCode: "M001",
    systemQuantity: 100,
    physicalQuantity: 0,
    stockVersion: 1,
    reason: "Physical count",
  },
};
const review = {
  kind: "REVIEW",
  targetId: "ADJ-000001",
  uncertain: true,
  body: {
    requestId: pending.body.requestId,
    status: "APPROVED",
    version: 1,
    rejectionReason: "",
  },
};
test("Store recovery key separates accounts and locations", () => {
  assert.notEqual(
    adjustmentPendingKey(store),
    adjustmentPendingKey({ ...store, id: "other" }),
  );
  assert.notEqual(
    adjustmentPendingKey(store),
    adjustmentPendingKey({ ...store, assignedLocation: "LOC-002" }),
  );
});
test("Admin global review recovery survives a location reassignment", () =>
  assert.equal(
    adjustmentPendingKey(admin),
    adjustmentPendingKey({ ...admin, assignedLocation: "LOC-002" }),
  ));
test("empty tab has no saved adjustment operation", () =>
  assert.equal(readAdjustmentPending({ getItem: () => null }, store), null));
test("physical zero and stock version survive request recovery", () =>
  assert.deepEqual(
    readAdjustmentPending({ getItem: () => JSON.stringify(pending) }, store),
    pending,
  ));
test("recovery rejects cross-role, cross-location and corrupt intent data", () => {
  for (const raw of [
    "bad JSON",
    "{}",
    JSON.stringify({
      ...pending,
      body: { ...pending.body, locationCode: "LOC-002" },
    }),
    JSON.stringify(review),
  ])
    assert.throws(() => readAdjustmentPending({ getItem: () => raw }, store));
  assert.throws(() =>
    readAdjustmentPending(
      { getItem: () => JSON.stringify(pending) },
      { ...store, role: "PRODUCTION_MANAGER" },
    ),
  );
});
test("intent is durable and uncertain before any HTTP response arrives", () => {
  const data = new Map(),
    storage = {
      setItem: (key, value) => data.set(key, value),
      getItem: (key) => data.get(key) ?? null,
    };
  persistAdjustmentPending(storage, store, pending);
  const reloaded = readAdjustmentPending(storage, store);
  assert.equal(reloaded.uncertain, true);
  assert.equal(reloaded.body.requestId, pending.body.requestId);
  assert.equal(adjustmentRejectionIsFinal({ status: 403 }, reloaded), false);
});
test("saved Admin decision round-trips with exact target/reason/version", () =>
  assert.deepEqual(
    readAdjustmentPending({ getItem: () => JSON.stringify(review) }, admin),
    review,
  ));
test("a recount or changed stock version cannot silently reuse a pending operation", () => {
  assert.equal(
    sameAdjustmentOperation(pending, {
      ...pending,
      body: { ...pending.body, requestId: "other" },
    }),
    true,
  );
  for (const [key, value] of [
    ["physicalQuantity", 1],
    ["systemQuantity", 99],
    ["stockVersion", 2],
    ["reason", "different"],
    ["materialCode", "M002"],
    ["locationCode", "LOC-002"],
  ])
    assert.equal(
      sameAdjustmentOperation(pending, {
        ...pending,
        body: { ...pending.body, [key]: value },
      }),
      false,
    );
});
test("review retries cannot change target, decision, rejection reason or expected version", () => {
  assert.equal(
    sameAdjustmentOperation(review, { ...review, targetId: "ADJ-000002" }),
    false,
  );
  for (const [key, value] of [
    ["status", "REJECTED"],
    ["rejectionReason", "recount"],
    ["version", 2],
  ])
    assert.equal(
      sameAdjustmentOperation(review, {
        ...review,
        body: { ...review.body, [key]: value },
      }),
      false,
    );
});
test("network/auth/5xx/proxy-success errors preserve an earlier ambiguous result", () => {
  for (const status of [0, 200, 401, 403, 408, 429, 500, 503])
    assert.equal(
      adjustmentRejectionIsFinal({ status }, { ...pending, uncertain: true }),
      false,
    );
  assert.equal(adjustmentRejectionIsFinal({ status: 400 }, pending), true);
});
test("ID conflicts remain unresolved; current-state rejections can safely release intent", () => {
  for (const code of ["ADJUSTMENT_ID_CONFLICT", "ADJUSTMENT_CONFLICT"])
    assert.equal(
      adjustmentRejectionIsFinal({ status: 409, code }, pending),
      false,
    );
  for (const code of [
    "ADJUSTMENT_STOCK_CHANGED",
    "ADJUSTMENT_PENDING",
    "ADJUSTMENT_ALREADY_REVIEWED",
    "ADJUSTMENT_CHANGED",
    "ADJUSTMENT_NO_DIFFERENCE",
  ])
    assert.equal(
      adjustmentRejectionIsFinal(
        { status: 409, code },
        { ...pending, uncertain: true },
      ),
      true,
    );
});
test("create confirmation accepts physical zero but rejects altered snapshot metadata", () => {
  const response = {
    success: true,
    request: { ...pending.body, id: "ADJ-000001", status: "PENDING" },
  };
  assert.equal(isConfirmedAdjustmentResult(pending, response), true);
  for (const [key, value] of [
    ["stockVersion", 2],
    ["physicalQuantity", 1],
    ["systemQuantity", 99],
  ])
    assert.equal(
      isConfirmedAdjustmentResult(pending, {
        success: true,
        request: { ...response.request, [key]: value },
      }),
      false,
    );
});
test("approved response must contain a linked TXN record before resolving the intent", () => {
  const response = {
    success: true,
    request: {
      id: review.targetId,
      status: "APPROVED",
      appliedTransactionId: "TXN-000002",
    },
  };
  assert.equal(isConfirmedAdjustmentResult(review, response), true);
  assert.equal(
    isConfirmedAdjustmentResult(review, {
      success: true,
      request: { ...response.request, appliedTransactionId: null },
    }),
    false,
  );
  assert.equal(isConfirmedAdjustmentResult(review, { success: true }), false);
});
test("rejected response does not require an applied stock transaction", () =>
  assert.equal(
    isConfirmedAdjustmentResult(
      { ...review, body: { ...review.body, status: "REJECTED" } },
      {
        success: true,
        request: {
          id: review.targetId,
          status: "REJECTED",
          appliedTransactionId: null,
        },
      },
    ),
    true,
  ));
