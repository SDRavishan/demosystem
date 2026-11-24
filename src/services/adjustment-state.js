export const adjustmentPendingKey = (user) =>
  `sumithra_pending_adjustment_v1:${user.id}:${user.role}:${user.role === "ADMIN" ? "ALL" : user.assignedLocation}`;
export function readAdjustmentPending(storage, user) {
  const raw = storage.getItem(adjustmentPendingKey(user));
  if (!raw) return null;
  const pending = JSON.parse(raw),
    body = pending?.body;
  if (!body || !/^[a-f0-9-]{36}$/i.test(body.requestId))
    throw new Error("Invalid saved adjustment operation.");
  if (pending.kind === "SUBMIT") {
    if (
      user.role !== "STORE_MANAGER" ||
      body.locationCode !== user.assignedLocation ||
      typeof body.materialCode !== "string" ||
      typeof body.systemQuantity !== "number" ||
      typeof body.physicalQuantity !== "number" ||
      !Number.isInteger(body.stockVersion) ||
      typeof body.reason !== "string"
    )
      throw new Error("Invalid saved adjustment submission.");
  } else if (pending.kind === "REVIEW") {
    if (
      user.role !== "ADMIN" ||
      !/^ADJ-\d{6,10}$/.test(pending.targetId) ||
      !["APPROVED", "REJECTED"].includes(body.status) ||
      !Number.isInteger(body.version) ||
      typeof body.rejectionReason !== "string"
    )
      throw new Error("Invalid saved adjustment review.");
  } else throw new Error("Invalid saved adjustment operation.");
  return pending;
}
export function persistAdjustmentPending(storage, user, pending) {
  const durable = { ...pending, uncertain: true };
  storage.setItem(adjustmentPendingKey(user), JSON.stringify(durable));
  return durable;
}
export function sameAdjustmentOperation(left, right) {
  if (left.kind !== right.kind || left.targetId !== right.targetId)
    return false;
  const keys =
    left.kind === "SUBMIT"
      ? [
          "locationCode",
          "materialCode",
          "systemQuantity",
          "physicalQuantity",
          "stockVersion",
          "reason",
        ]
      : ["status", "version", "rejectionReason"];
  return keys.every((key) => left.body[key] === right.body[key]);
}
export function adjustmentRejectionIsFinal(error, pending) {
  if (["ADJUSTMENT_ID_CONFLICT", "ADJUSTMENT_CONFLICT"].includes(error.code))
    return false;
  if (
    [
      "ADJUSTMENT_NOT_FOUND",
      "ADJUSTMENT_PENDING",
      "ADJUSTMENT_STOCK_CHANGED",
      "ADJUSTMENT_NO_DIFFERENCE",
      "ADJUSTMENT_STOCK_MISSING",
      "ADJUSTMENT_ALREADY_REVIEWED",
      "ADJUSTMENT_CHANGED",
      "ADJUSTMENT_LOCATION_INACTIVE",
      "ADJUSTMENT_UNIT_CHANGED",
      "STOCK_VERSION_LIMIT",
      "STOCK_LIMIT",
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
export function isConfirmedAdjustmentResult(pending, result) {
  const request = result?.request;
  if (
    result?.success !== true ||
    !request ||
    !/^ADJ-\d{6,10}$/.test(request.id)
  )
    return false;
  if (pending.kind === "REVIEW")
    return (
      request.id === pending.targetId &&
      request.status === pending.body.status &&
      (request.status !== "APPROVED" ||
        /^TXN-\d{6,10}$/.test(request.appliedTransactionId))
    );
  return (
    request.locationCode === pending.body.locationCode &&
    request.materialCode === pending.body.materialCode &&
    request.systemQuantity === pending.body.systemQuantity &&
    request.physicalQuantity === pending.body.physicalQuantity &&
    request.stockVersion === pending.body.stockVersion &&
    request.reason === pending.body.reason
  );
}
