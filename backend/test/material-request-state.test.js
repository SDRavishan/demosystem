import { test } from "node:test";
import assert from "node:assert/strict";
import {
  requestPendingKey,
  readRequestPending,
  persistRequestPending,
  sameRequestOperation,
  requestRejectionIsFinal,
  isConfirmedRequestResult,
} from "../../src/services/material-request-state.js";
const user = {
  id: "production-user",
  role: "PRODUCTION_MANAGER",
  assignedLocation: "LOC-001",
};
const pending = {
  kind: "SUBMIT",
  uncertain: false,
  body: {
    requestId: "070df2b6-dcb8-4666-8c64-9068cc4110a1",
    locationCode: "LOC-001",
    materialCode: "M001",
    quantity: 10,
    requiredDate: "2026-11-24",
    reason: "Production",
  },
};
const review = {
  kind: "REVIEW",
  targetId: "REQ-000001",
  uncertain: true,
  body: {
    requestId: pending.body.requestId,
    locationCode: "LOC-001",
    status: "APPROVED",
    version: 1,
  },
};
const store = { ...user, role: "STORE_MANAGER" };
test("pending keys isolate users, roles and locations", () => {
  for (const change of [
    { id: "other" },
    { role: "STORE_MANAGER" },
    { assignedLocation: "LOC-002" },
  ])
    assert.notEqual(
      requestPendingKey(user),
      requestPendingKey({ ...user, ...change }),
    );
});
test("an empty tab has no pending request", () =>
  assert.equal(readRequestPending({ getItem: () => null }, user), null));
test("an intent is durable and uncertain before any network response", () => {
  const map = new Map(),
    storage = {
      setItem: (k, v) => map.set(k, v),
      getItem: (k) => map.get(k) ?? null,
    };
  persistRequestPending(storage, user, pending);
  const saved = readRequestPending(storage, user);
  assert.equal(saved.uncertain, true);
  assert.equal(saved.body.requestId, pending.body.requestId);
  assert.equal(requestRejectionIsFinal({ status: 403 }, saved), false);
});
test("saved decision round-trips with the exact request ID and version", () =>
  assert.deepEqual(
    readRequestPending({ getItem: () => JSON.stringify(review) }, store),
    review,
  ));
test("corrupt, cross-role and cross-location intents fail closed", () => {
  for (const raw of [
    "not JSON",
    "{}",
    JSON.stringify({
      ...pending,
      body: { ...pending.body, locationCode: "LOC-002" },
    }),
    JSON.stringify(review),
  ])
    assert.throws(() => readRequestPending({ getItem: () => raw }, user));
});
test("changed request details cannot reuse an unresolved creation", () => {
  assert.equal(
    sameRequestOperation(pending, {
      ...pending,
      body: { ...pending.body, requestId: "different" },
    }),
    true,
  );
  for (const [key, value] of [
    ["quantity", 11],
    ["materialCode", "M002"],
    ["requiredDate", "2026-11-25"],
    ["reason", "different"],
    ["locationCode", "LOC-002"],
  ])
    assert.equal(
      sameRequestOperation(pending, {
        ...pending,
        body: { ...pending.body, [key]: value },
      }),
      false,
    );
});
test("decision retries retain exact target, decision and expected version", () => {
  assert.equal(
    sameRequestOperation(review, { ...review, targetId: "REQ-000002" }),
    false,
  );
  assert.equal(
    sameRequestOperation(review, {
      ...review,
      body: { ...review.body, status: "REJECTED" },
    }),
    false,
  );
  assert.equal(
    sameRequestOperation(review, {
      ...review,
      body: { ...review.body, version: 2 },
    }),
    false,
  );
  assert.equal(sameRequestOperation(review, pending), false);
});
test("network/auth/5xx/malformed-success responses cannot settle an earlier ambiguous operation", () => {
  for (const status of [0, 200, 401, 403, 408, 429, 500, 503])
    assert.equal(
      requestRejectionIsFinal({ status }, { ...pending, uncertain: true }),
      false,
    );
  assert.equal(requestRejectionIsFinal({ status: 400 }, pending), true);
  assert.equal(
    requestRejectionIsFinal(
      { status: 409, code: "REQUEST_ID_CONFLICT" },
      pending,
    ),
    false,
  );
});
test("application-level decision conflicts can release an operation after a safe same-ID lookup", () => {
  for (const code of [
    "REQUEST_ALREADY_REVIEWED",
    "REQUEST_CHANGED",
    "REQUEST_NOT_FOUND",
    "REQUIRED_DATE_PAST",
    "REQUEST_MATERIAL_NOT_FOUND",
  ])
    assert.equal(
      requestRejectionIsFinal(
        { status: 409, code },
        { ...pending, uncertain: true },
      ),
      true,
    );
});
test("create acknowledgement accepts current reviewed status but rejects a wrong material/quantity", () => {
  const result = {
    success: true,
    request: { id: "REQ-000001", ...pending.body, status: "APPROVED" },
  };
  assert.equal(isConfirmedRequestResult(pending, result), true);
  assert.equal(
    isConfirmedRequestResult(pending, {
      success: true,
      request: { ...result.request, quantity: 11 },
    }),
    false,
  );
  assert.equal(isConfirmedRequestResult(pending, { success: true }), false);
});
test("decision acknowledgement must match its target and chosen status", () => {
  assert.equal(
    isConfirmedRequestResult(review, {
      success: true,
      request: {
        id: review.targetId,
        locationCode: "LOC-001",
        status: "APPROVED",
      },
    }),
    true,
  );
  assert.equal(
    isConfirmedRequestResult(review, {
      success: true,
      request: {
        id: review.targetId,
        locationCode: "LOC-001",
        status: "REJECTED",
      },
    }),
    false,
  );
});
