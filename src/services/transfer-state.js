export const transferPendingKey = (user) =>
  `sumithra_pending_transfer_v1:${user.id}:${user.role}:${user.assignedLocation}`;
const number = (value) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 999999999.999 &&
  /^(0|[1-9]\d*)(\.\d{1,3})?$/.test(String(value));
const version = (value) =>
  Number.isInteger(value) && value > 0 && value <= 4294967295;
export function readTransferPending(storage, user) {
  const raw = storage.getItem(transferPendingKey(user));
  if (!raw) return null;
  const pending = JSON.parse(raw),
    body = pending?.body;
  if (
    user.role !== "STORE_MANAGER" ||
    !body ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      body.requestId,
    )
  )
    throw new Error("Invalid saved transfer operation.");
  if (pending.kind === "SEND") {
    if (
      body.fromLocationCode !== user.assignedLocation ||
      typeof body.toLocationCode !== "string" ||
      body.toLocationCode === body.fromLocationCode ||
      typeof body.materialCode !== "string" ||
      !number(body.quantity) ||
      body.quantity <= 0 ||
      !number(body.availableQuantity) ||
      !version(body.stockVersion) ||
      typeof body.reason !== "string" ||
      !body.reason.trim() ||
      body.reason.length > 500
    )
      throw new Error("Invalid saved transfer.");
  } else if (["RECEIVE", "ISSUE"].includes(pending.kind)) {
    if (
      !/^TRF-\d{6,10}$/.test(pending.targetId) ||
      body.locationCode !== user.assignedLocation ||
      !version(body.version) ||
      (pending.kind === "RECEIVE"
        ? body.confirmFullQuantity !== true
        : typeof body.issueReason !== "string" ||
          !body.issueReason.trim() ||
          body.issueReason.length > 500)
    )
      throw new Error("Invalid saved transfer decision.");
  } else throw new Error("Invalid saved transfer operation.");
  return { ...pending, uncertain: true };
}
export function persistTransferPending(storage, user, pending) {
  const durable = { ...pending, uncertain: true };
  storage.setItem(transferPendingKey(user), JSON.stringify(durable));
  return durable;
}
export function sameTransferOperation(left, right) {
  if (left.kind !== right.kind || left.targetId !== right.targetId)
    return false;
  const keys =
    left.kind === "SEND"
      ? [
          "fromLocationCode",
          "toLocationCode",
          "materialCode",
          "quantity",
          "availableQuantity",
          "stockVersion",
          "reason",
        ]
      : left.kind === "RECEIVE"
        ? ["locationCode", "version", "confirmFullQuantity"]
        : ["locationCode", "version", "issueReason"];
  return keys.every((key) => left.body[key] === right.body[key]);
}
export function transferRejectionIsFinal(error, pending) {
  if (
    [
      "TRANSFER_ID_CONFLICT",
      "TRANSFER_CONFLICT",
      "TRANSFER_REPLAY_UNAVAILABLE",
    ].includes(error.code)
  )
    return false;
  if (
    [
      "TRANSFER_NOT_FOUND",
      "TRANSFER_STOCK_CHANGED",
      "TRANSFER_STOCK_MISSING",
      "TRANSFER_LOCATION_UNAVAILABLE",
      "TRANSFER_MATERIAL_UNAVAILABLE",
      "TRANSFER_ALREADY_RECEIVED",
      "TRANSFER_CHANGED",
      "TRANSFER_ISSUE_ALREADY_REPORTED",
      "TRANSFER_UNIT_CHANGED",
      "TRANSFER_VERSION_LIMIT",
      "INSUFFICIENT_STOCK",
      "STOCK_LIMIT",
      "STOCK_VERSION_LIMIT",
      "NO_STOCK_CHANGE",
    ].includes(error.code)
  )
    return true;
  return (
    !pending.uncertain &&
    error.status >= 400 &&
    error.status < 500 &&
    ![408, 429].includes(error.status)
  );
}
export function isConfirmedTransferResult(pending, result) {
  const transfer = result?.transfer,
    body = pending.body;
  if (
    result?.success !== true ||
    !transfer ||
    !/^TRF-\d{6,10}$/.test(transfer.id) ||
    !["IN_TRANSIT", "ISSUE_REPORTED", "RECEIVED"].includes(transfer.status) ||
    !/^TXN-\d{6,10}$/.test(transfer.sentTransactionId)
  )
    return false;
  if (pending.kind === "SEND")
    return (
      transfer.fromLocationCode === body.fromLocationCode &&
      transfer.toLocationCode === body.toLocationCode &&
      transfer.materialCode === body.materialCode &&
      transfer.quantity === body.quantity &&
      transfer.stockVersion === body.stockVersion &&
      transfer.reason === body.reason
    );
  if (
    transfer.id !== pending.targetId ||
    transfer.toLocationCode !== body.locationCode
  )
    return false;
  if (pending.kind === "RECEIVE")
    return (
      transfer.status === "RECEIVED" &&
      /^TXN-\d{6,10}$/.test(transfer.receivedTransactionId)
    );
  return (
    ["ISSUE_REPORTED", "RECEIVED"].includes(transfer.status) &&
    transfer.issueReason === body.issueReason
  );
}