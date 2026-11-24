import { test } from "node:test";
import assert from "node:assert/strict";
import {
  transferPendingKey,
  readTransferPending,
  persistTransferPending,
  sameTransferOperation,
  transferRejectionIsFinal,
  isConfirmedTransferResult,
} from "../../src/services/transfer-state.js";
const user = { id: "s", role: "STORE_MANAGER", assignedLocation: "LOC-001" };
const pending = {
  kind: "SEND",
  uncertain: false,
  body: {
    requestId: "00d17fc3-86ac-4c0e-9121-8c60377b9ce3",
    fromLocationCode: "LOC-001",
    toLocationCode: "LOC-002",
    materialCode: "M001",
    quantity: 20.125,
    availableQuantity: 100,
    stockVersion: 1,
    reason: "Production replenishment",
  },
};
const transfer = {
  id: "TRF-000001",
  status: "IN_TRANSIT",
  fromLocationCode: "LOC-001",
  toLocationCode: "LOC-002",
  materialCode: "M001",
  quantity: 20.125,
  stockVersion: 1,
  reason: pending.body.reason,
  sentTransactionId: "TXN-000001",
  receivedTransactionId: null,
};
const receipt = {
  kind: "RECEIVE",
  targetId: transfer.id,
  uncertain: true,
  body: {
    requestId: pending.body.requestId,
    locationCode: "LOC-002",
    version: 1,
    confirmFullQuantity: true,
  },
};
const issue = {
  kind: "ISSUE",
  targetId: transfer.id,
  uncertain: true,
  body: {
    requestId: pending.body.requestId,
    locationCode: "LOC-002",
    version: 1,
    issueReason: "Check damaged package",
  },
};
const dest = { ...user, assignedLocation: "LOC-002" };
test("transfer recovery separates actor, role and assigned location", () => {
  for (const change of [
    { id: "other" },
    { role: "ADMIN" },
    { assignedLocation: "LOC-003" },
  ])
    assert.notEqual(
      transferPendingKey(user),
      transferPendingKey({ ...user, ...change }),
    );
});
test("empty storage has no pending transfer", () =>
  assert.equal(readTransferPending({ getItem: () => null }, user), null));
test("intent persists before network with an uncertain outcome", () => {
  let saved;
  const durable = persistTransferPending(
    {
      setItem: (key, raw) => {
        assert.equal(key, transferPendingKey(user));
        saved = raw;
      },
    },
    user,
    pending,
  );
  assert.equal(durable.uncertain, true);
  assert.deepEqual(JSON.parse(saved), durable);
  assert.equal(pending.uncertain, false);
});
test("same UUID, details and three-decimal quantity survive reload", () =>
  assert.deepEqual(
    readTransferPending({ getItem: () => JSON.stringify(pending) }, user),
    { ...pending, uncertain: true },
  ));
test("incoming receipt and issue intents restore only for their assigned destination", () => {
  for (const saved of [receipt, issue]) {
    assert.deepEqual(
      readTransferPending({ getItem: () => JSON.stringify(saved) }, dest),
      saved,
    );
    assert.throws(() =>
      readTransferPending({ getItem: () => JSON.stringify(saved) }, user),
    );
  }
});
for (const raw of [
  "bad JSON",
  "{}",
  JSON.stringify({ ...pending, kind: "BAD" }),
  JSON.stringify({ ...pending, body: { ...pending.body, quantity: -1 } }),
  JSON.stringify({ ...pending, body: { ...pending.body, quantity: 0.0001 } }),
  JSON.stringify({ ...pending, body: { ...pending.body, stockVersion: 0 } }),
  JSON.stringify({ ...pending, body: { ...pending.body, requestId: "bad" } }),
  JSON.stringify({
    ...pending,
    body: { ...pending.body, toLocationCode: "LOC-001" },
  }),
])
  test(
    "corrupt or unsupported saved intent is blocked: " + raw.slice(0, 40),
    () =>
      assert.throws(() => readTransferPending({ getItem: () => raw }, user)),
  );
test("Admin and production cannot restore Store mutation intents", () => {
  for (const role of ["ADMIN", "PRODUCTION_MANAGER"])
    assert.throws(() =>
      readTransferPending(
        { getItem: () => JSON.stringify(pending) },
        { ...user, role },
      ),
    );
});
test("storage failure prevents a falsely durable transfer request", () =>
  assert.throws(() =>
    persistTransferPending(
      {
        setItem: () => {
          throw new Error("Quota");
        },
      },
      user,
      pending,
    ),
  ));
test("same-operation comparison ignores UUID but checks each send detail", () => {
  assert.equal(
    sameTransferOperation(pending, {
      ...pending,
      body: { ...pending.body, requestId: "different" },
    }),
    true,
  );
  for (const key of [
    "fromLocationCode",
    "toLocationCode",
    "materialCode",
    "quantity",
    "availableQuantity",
    "stockVersion",
    "reason",
  ])
    assert.equal(
      sameTransferOperation(pending, {
        ...pending,
        body: { ...pending.body, [key]: "different" },
      }),
      false,
      key,
    );
});
test("incoming operation matching checks action, target, location, version and confirmation/reason", () => {
  assert.equal(sameTransferOperation(receipt, issue), false);
  for (const p of [receipt, issue]) {
    assert.equal(
      sameTransferOperation(p, { ...p, targetId: "TRF-000002" }),
      false,
    );
    for (const key of Object.keys(p.body).filter((k) => k !== "requestId"))
      assert.equal(
        sameTransferOperation(p, {
          ...p,
          body: { ...p.body, [key]: "different" },
        }),
        false,
        key,
      );
  }
});
for (const status of [408, 429, 500, 503])
  test(`temporary ${status} retains operation key`, () =>
    assert.equal(transferRejectionIsFinal({ status }, pending), false));
test("unknown auth failure after possible commit retains intent", () =>
  assert.equal(
    transferRejectionIsFinal({ status: 403 }, { ...pending, uncertain: true }),
    false,
  ));
test("fresh definite validation failure allows corrected submission", () =>
  assert.equal(
    transferRejectionIsFinal(
      { status: 400, code: "VALIDATION_ERROR" },
      pending,
    ),
    true,
  ));
for (const code of [
  "TRANSFER_ID_CONFLICT",
  "TRANSFER_CONFLICT",
  "TRANSFER_REPLAY_UNAVAILABLE",
])
  test(code + " requires reconciliation without new UUID", () =>
    assert.equal(
      transferRejectionIsFinal({ status: 409, code }, pending),
      false,
    ),
  );
for (const code of [
  "TRANSFER_STOCK_CHANGED",
  "TRANSFER_ALREADY_RECEIVED",
  "TRANSFER_CHANGED",
  "TRANSFER_STOCK_MISSING",
  "TRANSFER_LOCATION_UNAVAILABLE",
  "TRANSFER_UNIT_CHANGED",
  "INSUFFICIENT_STOCK",
  "STOCK_LIMIT",
  "TRANSFER_VERSION_LIMIT",
])
  test(
    code + " definitively rejected before an operation record was committed",
    () =>
      assert.equal(
        transferRejectionIsFinal(
          { status: 409, code },
          { ...pending, uncertain: true },
        ),
        true,
      ),
  );
test("confirmed send requires matching immutable details and outbound transaction link", () => {
  const result = { success: true, transfer };
  assert.equal(isConfirmedTransferResult(pending, result), true);
  for (const change of [
    { quantity: 21 },
    { materialCode: "M002" },
    { stockVersion: 2 },
    { reason: "Other" },
    { fromLocationCode: "LOC-003" },
    { sentTransactionId: null },
    { status: "UNKNOWN" },
  ])
    assert.equal(
      isConfirmedTransferResult(pending, {
        ...result,
        transfer: { ...transfer, ...change },
      }),
      false,
    );
});
test("send replay may already be fully received", () =>
  assert.equal(
    isConfirmedTransferResult(pending, {
      success: true,
      transfer: {
        ...transfer,
        status: "RECEIVED",
        receivedTransactionId: "TXN-000002",
      },
    }),
    true,
  ));
test("receipt acknowledgement requires RECEIVED and an inbound history link", () => {
  const result = {
    success: true,
    transfer: {
      ...transfer,
      status: "RECEIVED",
      receivedTransactionId: "TXN-000002",
    },
  };
  assert.equal(isConfirmedTransferResult(receipt, result), true);
  assert.equal(
    isConfirmedTransferResult(receipt, { ...result, transfer }),
    false,
  );
  assert.equal(
    isConfirmedTransferResult(receipt, {
      ...result,
      transfer: { ...result.transfer, receivedTransactionId: null },
    }),
    false,
  );
});
test("issue replay can be received later but must preserve exact issue details", () => {
  for (const status of ["ISSUE_REPORTED", "RECEIVED"])
    assert.equal(
      isConfirmedTransferResult(issue, {
        success: true,
        transfer: { ...transfer, status, issueReason: issue.body.issueReason },
      }),
      true,
    );
  assert.equal(
    isConfirmedTransferResult(issue, {
      success: true,
      transfer: { ...transfer, status: "ISSUE_REPORTED", issueReason: "Other" },
    }),
    false,
  );
});
test("malformed acknowledgements never clear saved intent", () => {
  for (const result of [
    null,
    {},
    { success: false, transfer },
    { success: true },
    { success: true, transfer: { ...transfer, id: "bad" } },
  ])
    assert.equal(isConfirmedTransferResult(pending, result), false);
});