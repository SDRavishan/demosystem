import { ApiError } from "./errors.js";
import { decimal, thousandths, publicTransaction } from "./stock-values.js";

// Internal DB-only helper shared by regular movements and approved adjustments.
// Caller must already lock material and the stock row on this transaction's connection.
export async function applyStockChange(
  connection,
  {
    actor,
    material,
    old,
    locationCode,
    type,
    date,
    next,
    notes,
    adjustmentId = null,
  },
) {
  const previous = thousandths(old.quantity),
    amount = Math.abs(next - previous),
    minimum = thousandths(material.minimum_stock);
  if (!Number.isSafeInteger(next) || next < 0)
    throw new ApiError(
      409,
      "INSUFFICIENT_STOCK",
      "The resulting stock quantity cannot be negative.",
    );
  if (next > 999999999999)
    throw new ApiError(
      409,
      "STOCK_LIMIT",
      "The resulting quantity exceeds the supported stock limit.",
    );
  if (amount === 0)
    throw new ApiError(409, "NO_STOCK_CHANGE", "No stock change is required.");
  if (Number(old.version) >= 4294967295)
    throw new ApiError(
      409,
      "STOCK_VERSION_LIMIT",
      "Stock version limit reached. Contact the administrator.",
    );
  const low = next < minimum,
    queueAlert = low && (!old.low_alert_open || previous >= minimum);
  await connection.execute(
    "UPDATE warehouse_stock SET quantity = ?, version = version + 1, low_alert_open = ? WHERE location_code = ? AND material_code = ?",
    [decimal(next), low, locationCode, material.code],
  );
  const [insert] = await connection.execute(
    `INSERT INTO stock_transactions
 (transaction_date, type, location_code, material_code, material_name, quantity, unit,
 previous_quantity, new_quantity, performed_by, performed_by_name, notes, created_at)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
    [
      date,
      type,
      locationCode,
      material.code,
      material.name,
      decimal(amount),
      material.unit,
      decimal(previous),
      decimal(next),
      actor.id,
      actor.full_name,
      notes,
    ],
  );
  const transaction = publicTransaction({
    id: insert.insertId,
    date,
    type,
    location_code: locationCode,
    material_code: material.code,
    material_name: material.name,
    quantity: decimal(amount),
    unit: material.unit,
    previous_quantity: decimal(previous),
    new_quantity: decimal(next),
    performed_by: actor.id,
    performed_by_name: actor.full_name,
    notes,
    created_at: new Date().toISOString(),
    adjustment_request_id: adjustmentId,
  });
  if (queueAlert)
    await connection.execute(
      "INSERT INTO stock_alert_outbox (transaction_id, payload_json, available_at, created_at) VALUES (?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
      [
        insert.insertId,
        JSON.stringify({
          event: "LOW_STOCK",
          locationCode,
          materialCode: material.code,
          materialName: material.name,
          quantity: Number(decimal(next)),
          minimumStock: Number(material.minimum_stock),
          unit: material.unit,
          transactionId: transaction.id,
        }),
      ],
    );
  return {
    transaction,
    previousQuantity: Number(decimal(previous)),
    newQuantity: Number(decimal(next)),
    alertQueued: queueAlert,
  };
}