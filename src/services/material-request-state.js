// A single unresolved intent per account/role/location in this tab. No auth tokens.
export const requestPendingKey = (user) =>
  `sumithra_pending_material_request_v1:${user.id}:${user.role}:${user.assignedLocation}`;
export function readRequestPending(storage, user) {
  const raw = storage.getItem(requestPendingKey(user));
  if (!raw) return null;
  const pending = JSON.parse(raw),
    body = pending?.body;
  if (
    !body ||
    !/^[a-f0-9-]{36}$/i.test(body.requestId) ||
    body.locationCode !== user.assignedLocation
  )
    throw new Error("Invalid saved material request.");
  if (pending.kind === "SUBMIT") {
    if (
      user.role !== "PRODUCTION_MANAGER" ||
      typeof body.materialCode !== "string" ||
      typeof body.quantity !== "number" ||
      typeof body.requiredDate !== "string" ||
      typeof body.reason !== "string"
    )
      throw new Error("Invalid saved submission.");
  } else if (pending.kind === "REVIEW") {
    if (
      user.role !== "STORE_MANAGER" ||
      !/^REQ-\d{6,10}$/.test(pending.targetId) ||
      !["APPROVED", "REJECTED"].includes(body.status) ||
      !Number.isInteger(body.version)
    )
      throw new Error("Invalid saved decision.");
  } else throw new Error("Invalid saved operation.");
  return pending;
}
export function persistRequestPending(storage, user, pending) {
  const durable = { ...pending, uncertain: true };
  storage.setItem(requestPendingKey(user), JSON.stringify(durable));
  return durable;
}
export function sameRequestOperation(left, right) {
  if (left.kind !== right.kind || left.targetId !== right.targetId)
    return false;
  const keys =
    left.kind === "SUBMIT"
      ? ["materialCode", "quantity", "requiredDate", "reason", "locationCode"]
      : ["status", "version", "locationCode"];
  return keys.every((key) => left.body[key] === right.body[key]);
}
export function requestRejectionIsFinal(error, pending) {
  if (error.code === "REQUEST_ID_CONFLICT") return false;
  if (
    [
      "REQUEST_ALREADY_REVIEWED",
      "REQUEST_CHANGED",
      "REQUEST_NOT_FOUND",
      "REQUIRED_DATE_PAST",
      "REQUEST_MATERIAL_NOT_FOUND",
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
export function isConfirmedRequestResult(pending, result) {
  const request = result?.request;
  if (
    result?.success !== true ||
    !request ||
    !/^REQ-\d{6,10}$/.test(request.id) ||
    request.locationCode !== pending.body.locationCode
  )
    return false;
  if (pending.kind === "REVIEW")
    return (
      request.id === pending.targetId && request.status === pending.body.status
    );
  return (
    request.materialCode === pending.body.materialCode &&
    request.quantity === pending.body.quantity &&
    request.requiredDate === pending.body.requiredDate &&
    request.reason === pending.body.reason
  );
}
