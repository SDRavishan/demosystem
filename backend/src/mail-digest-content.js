import { createHash } from "node:crypto";
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const number = (value) =>
  new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 }).format(
    Number(value),
  );
const time = (value) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
export function digestWindow(value, seconds = 300) {
  const millis = new Date(value).getTime();
  if (
    !Number.isFinite(millis) ||
    !Number.isInteger(seconds) ||
    seconds < 60 ||
    seconds > 3600
  )
    throw new Error("Invalid digest window.");
  const start = Math.floor(millis / (seconds * 1000)) * seconds * 1000;
  return { start: new Date(start), end: new Date(start + seconds * 1000) };
}
export function lowStockDigestMessage({ digest, rows, settings }) {
  if (!rows.length) throw new Error("An empty digest cannot be sent.");
  const sorted = [...rows].sort(
    (a, b) =>
      a.context.location_code.localeCompare(b.context.location_code) ||
      a.context.material_code.localeCompare(b.context.material_code),
  );
  const key = createHash("sha256")
    .update(`${digest.id}:${digest.recipient_email}`)
    .digest("hex")
    .slice(0, 32);
  const cells = sorted.map(({ context: c }) => [
    `${c.location_code} — ${c.location_name}`,
    `${c.material_code} — ${c.material_name}`,
    `${number(c.current_quantity)} ${c.current_unit}`,
    `${number(c.minimum_stock)} ${c.current_unit}`,
  ]);
  const period = `${time(digest.window_start)} — ${time(digest.window_end)}`;
  return {
    from: { name: settings.fromName, address: settings.fromEmail },
    to: { address: digest.recipient_email },
    envelope: { from: settings.fromEmail, to: [digest.recipient_email] },
    subject: `Low stock summary: ${sorted.length} ${sorted.length === 1 ? "material" : "materials"}`,
    messageId: `<sumithra-stock-digest.${digest.id}.${key}@${settings.messageDomain}>`,
    text: `SUMITHRA GARMENT\nLow Stock Summary\nCollection window (Sri Lanka): ${period}\n\nLocation | Material | Current quantity | Minimum\n${cells.map((row) => row.join(" | ")).join("\n")}\n\nQuantities were checked before sending. Sign in for live stock levels.\nDigest reference: DIGEST-${digest.id}\n`,
    html: `<!doctype html><html><body style="margin:0;background:#f4f8fc;font-family:Arial,sans-serif;color:#082332"><div style="max-width:780px;margin:24px auto;background:white;border:1px solid #d8e3ef;border-radius:12px;overflow:hidden"><div style="background:#082332;color:white;padding:22px"><strong style="color:#f20d24">SUMITHRA</strong> GARMENT</div><div style="padding:24px"><h1 style="font-size:23px;margin:0 0 10px">Low Stock Summary</h1><p style="color:#5f7399;font-size:13px;line-height:1.6">${escape(sorted.length)} material records need attention.<br>Collection window (Sri Lanka): ${escape(period)}</p><table style="width:100%;border-collapse:collapse;text-align:left"><thead><tr>${["Location", "Material", "Current Qty", "Minimum"].map((label) => `<th scope="col" style="background:#f4f6fa;padding:12px 8px;font-size:12px">${label}</th>`).join("")}</tr></thead><tbody>${cells.map((row) => `<tr>${row.map((value) => `<td style="padding:12px 8px;font-size:13px;border-bottom:1px solid #e5edf5">${escape(value)}</td>`).join("")}</tr>`).join("")}</tbody></table><p style="color:#5f7399;font-size:12px;line-height:1.6">Quantities were checked before sending. Sign in to review live stock levels.<br>Digest reference: DIGEST-${escape(digest.id)}</p></div></div></body></html>`,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
}