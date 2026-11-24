// Persists only an unresolved stock intent in this tab, never a password/session token.
export const pendingKey = (user) =>
  `sumithra_pending_stock_v1:${user.id}:${user.assignedLocation}`;
export function readPending(storage, user) {
  const raw = storage.getItem(pendingKey(user));
  if (!raw) return null;
  const saved = JSON.parse(raw),
    body = saved?.body;
  if (
    !body ||
    !/^[a-f0-9-]{36}$/i.test(body.requestId) ||
    body.locationCode !== user.assignedLocation ||
    !["STOCK_IN", "STOCK_OUT"].includes(body.type) ||
    typeof body.materialCode !== "string" ||
    typeof body.quantity !== "number" ||
    typeof body.date !== "string" ||
    typeof body.notes !== "string"
  )
    throw new Error(
      "The saved stock request is invalid. Contact the administrator before submitting another movement.",
    );
  return saved;
}
export function persistBeforeSend(storage, user, pending) {
  const durable = { ...pending, uncertain: true };
  storage.setItem(pendingKey(user), JSON.stringify(durable));
  return durable;
}
export function sameMovement(left, right) {
  return [
    "type",
    "materialCode",
    "locationCode",
    "quantity",
    "date",
    "notes",
  ].every((key) => left[key] === right[key]);
}
export function isDefinitiveRejection(error, pending) {
  if (error.code === "IDEMPOTENCY_CONFLICT") return false;
  if (
    ["INSUFFICIENT_STOCK", "STOCK_LIMIT", "STOCK_VERSION_LIMIT"].includes(
      error.code,
    )
  )
    return true;
  // On a first attempt, an HTTP 4xx is a rejection. After an uncertain earlier
  // attempt, auth/proxy/CSRF errors do not settle that earlier commit's outcome.
  return (
    !pending.uncertain &&
    error.status >= 400 &&
    error.status < 500 &&
    ![408, 429].includes(error.status)
  );
}
