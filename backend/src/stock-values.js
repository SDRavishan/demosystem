import { z } from "zod";

export const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(20)
  .regex(/^[A-Z0-9][A-Z0-9_-]*$/);
export const quantitySchema = z
  .number()
  .gt(0)
  .max(999999999.999)
  .refine(
    (value) => /^(0|[1-9]\d*)(\.\d{1,3})?$/.test(String(value)),
    "Use at most three decimal places.",
  );
export function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1000-01-01") return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}
export const dateSchema = z.string().refine(validDate, "Select a valid date.");
export const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
// DECIMAL(12,3) <-> integer thousandths. All supported values fit a safe JS integer.
export function thousandths(value) {
  const [whole, fraction = ""] = String(value).split(".");
  return Number(whole) * 1000 + Number(fraction.padEnd(3, "0"));
}
export function decimal(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 999999999999)
    throw new RangeError("Quantity outside DECIMAL(12,3).");
  return `${Math.floor(value / 1000)}.${String(value % 1000).padStart(3, "0")}`;
}
export const stockStatus = (quantity, minimum) =>
  quantity < minimum
    ? "Low Stock"
    : quantity === minimum
      ? "Warning"
      : "Normal";
export function publicStock(row) {
  return {
    locationCode: row.location_code,
    locationName: row.location_name,
    materialCode: row.material_code,
    materialName: row.material_name,
    category: row.category_name,
    unit: row.unit,
    quantity: Number(row.quantity),
    minimumStockLevel: Number(row.minimum_stock),
    version: Number(row.version),
    stockStatus: stockStatus(
      thousandths(row.quantity),
      thousandths(row.minimum_stock),
    ),
  };
}
export function publicTransaction(row) {
  return {
    id: `TXN-${String(row.id).padStart(6, "0")}`,
    sequence: Number(row.id),
    date: row.date,
    type: row.type,
    locationCode: row.location_code,
    materialCode: row.material_code,
    materialName: row.material_name,
    quantity: Number(row.quantity),
    unit: row.unit,
    previousQuantity: Number(row.previous_quantity),
    newQuantity: Number(row.new_quantity),
    performedBy: row.performed_by,
    performedByName: row.performed_by_name,
    notes: row.notes,
    createdAt: row.created_at,
    referenceRequestId: row.adjustment_request_id
      ? `ADJ-${String(row.adjustment_request_id).padStart(6, "0")}`
      : row.transfer_id
        ? `TRF-${String(row.transfer_id).padStart(6, "0")}`
        : null,
    referenceTransferId: row.transfer_id
      ? `TRF-${String(row.transfer_id).padStart(6, "0")}`
      : null,
    adjustmentDirection:
      row.type === "ADJUSTMENT"
        ? Number(row.new_quantity) > Number(row.previous_quantity)
          ? "INCREASE"
          : "DECREASE"
        : null,
  };
}