import { createHash } from "node:crypto";
import { z } from "zod";
const code = z.string().regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/);
const quantity = z
  .number()
  .min(0)
  .max(999999999.999)
  .refine((value) => /^(0|[1-9]\d*)(\.\d{1,3})?$/.test(String(value)));
const payloadSchema = z
  .object({
    event: z.literal("LOW_STOCK"),
    locationCode: code,
    materialCode: code,
    materialName: z.string().min(1).max(120),
    quantity,
    minimumStock: quantity.refine((value) => value > 0),
    unit: z.enum(["m", "pcs", "rolls", "kg", "litres"]),
    transactionId: z.string().regex(/^TXN-\d{6,10}$/),
  })
  .strict();
export function parseLowStockEvent(raw, context) {
  let payload;
  try {
    payload = payloadSchema.parse(
      typeof raw === "string" ? JSON.parse(raw) : raw,
    );
  } catch {
    throw Object.assign(new Error("Invalid low-stock event."), {
      code: "INVALID_EMAIL_EVENT",
    });
  }
  if (
    payload.locationCode !== context.location_code ||
    payload.materialCode !== context.material_code ||
    payload.unit !== context.transaction_unit ||
    payload.quantity !== Number(context.event_quantity) ||
    payload.transactionId !==
      `TXN-${String(context.transaction_id).padStart(6, "0")}` ||
    payload.quantity >= payload.minimumStock
  )
    throw Object.assign(new Error("Low-stock event does not match history."), {
      code: "INVALID_EMAIL_EVENT",
    });
  return payload;
}
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ],
  );
const number = (value) =>
  new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 }).format(
    Number(value),
  );
export function lowStockMessage({ id, payload, context, recipient, settings }) {
  const key = createHash("sha256")
    .update(`${id}:${recipient}`)
    .digest("hex")
    .slice(0, 32);
  const eventAt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(context.event_at));
  const rows = [
    ["Location", `${context.location_code} — ${context.location_name}`],
    ["Material", `${context.material_code} — ${context.material_name}`],
    [
      "Quantity when alert occurred",
      `${number(payload.quantity)} ${payload.unit}`,
    ],
    [
      "Latest available quantity",
      `${number(context.current_quantity)} ${context.current_unit}`,
    ],
    [
      "Current minimum level",
      `${number(context.minimum_stock)} ${context.current_unit}`,
    ],
    ["Stock transaction", payload.transactionId],
    ["Alert time (Sri Lanka)", eventAt],
  ];
  return {
    from: { name: settings.fromName, address: settings.fromEmail },
    to: { address: recipient },
    // One recipient per envelope; other users' email addresses are not exposed.
    envelope: { from: settings.fromEmail, to: [recipient] },
    subject: `Low stock alert: ${payload.materialCode} at ${payload.locationCode}`,
    messageId: `<sumithra-low-stock.${id}.${key}@${settings.messageDomain}>`,
    text: `SUMITHRA GARMENT\nLow Stock Alert\n\n${rows.map(([label, value]) => `${label}: ${value}`).join("\n")}\n\nStock was below the minimum when this alert was prepared. Sign in to the system to review the latest stock.\nNotification reference: STOCK-ALERT-${id}\n`,
    html: `<!doctype html><html><body style="margin:0;background:#f4f8fc;font-family:Arial,sans-serif;color:#082332"><div style="max-width:620px;margin:24px auto;background:#fff;border:1px solid #d8e3ef;border-radius:12px;overflow:hidden"><div style="background:#082332;padding:22px;color:white"><strong style="color:#f20d24">SUMITHRA</strong> GARMENT</div><div style="padding:24px"><h1 style="font-size:23px;margin:0 0 12px">Low Stock Alert</h1><p style="color:#5f7399;line-height:1.6">The following material needs attention at this storage location.</p><table role="presentation" style="width:100%;border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="padding:12px 8px;border-bottom:1px solid #e5edf5;color:#5f7399;font-size:13px">${escape(label)}</td><td style="padding:12px 8px;border-bottom:1px solid #e5edf5;font-size:14px">${escape(value)}</td></tr>`).join("")}</table><p style="font-size:13px;color:#5f7399;line-height:1.6">Stock was below the minimum when this alert was prepared. Sign in to review the latest stock.</p><p style="font-size:12px;color:#5f7399">Notification reference: STOCK-ALERT-${escape(id)}</p></div></div></body></html>`,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}