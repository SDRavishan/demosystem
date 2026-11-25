export const REPORT_NAMES = {
  STOCK: "Current Stock Report",
  TRANSACTIONS: "Stock Transaction Report",
  REQUESTS: "Material Requests Report",
  ADJUSTMENTS: "Stock Adjustment Requests Report",
  TRANSFERS: "Stock Transfer Report",
};
export const STATUS_LABELS = {
  NORMAL: "Normal",
  WARNING: "Warning",
  LOW: "Low Stock",
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  IN_TRANSIT: "In Transit",
  RECEIVED: "Received",
  ISSUE_REPORTED: "Issue Reported",
};
export const TRANSACTION_TYPES = {
  STOCK_IN: "Stock In",
  STOCK_OUT: "Stock Out",
  ADJUSTMENT: "Adjustment",
  TRANSFER_OUT: "Transfer Out",
  TRANSFER_IN: "Transfer In",
};
export const STATUS_OPTIONS = {
  STOCK: ["NORMAL", "WARNING", "LOW"],
  REQUESTS: ["PENDING", "APPROVED", "REJECTED"],
  ADJUSTMENTS: ["PENDING", "APPROVED", "REJECTED"],
  TRANSFERS: ["IN_TRANSIT", "RECEIVED", "ISSUE_REPORTED"],
};
export const REPORT_LIMIT = 2000,
  REPORT_TTL_SECONDS = 900,
  REPORTS_PER_USER = 5,
  REPORT_PAGE_SIZE = 50;
export const COLUMNS = {
  STOCK: [
    ["location", "Location"],
    ["materialCode", "Material Code"],
    ["materialName", "Material Name"],
    ["quantity", "Quantity"],
    ["unit", "Unit"],
    ["minimum", "Minimum Level"],
    ["status", "Stock Status"],
  ],
  TRANSACTIONS: [
    ["id", "Transaction No."],
    ["dateText", "Date"],
    ["location", "Location"],
    ["typeText", "Type"],
    ["materialCode", "Material Code"],
    ["materialName", "Material Name"],
    ["quantity", "Quantity"],
    ["unit", "Unit"],
    ["notes", "Notes"],
  ],
  REQUESTS: [
    ["id", "Request ID"],
    ["dateText", "Submitted"],
    ["location", "Location"],
    ["requestedByName", "Requested By"],
    ["materialCode", "Material Code"],
    ["materialName", "Material Name"],
    ["quantity", "Quantity"],
    ["unit", "Unit"],
    ["requiredDateText", "Required By"],
    ["reason", "Reason"],
    ["status", "Status"],
  ],
  ADJUSTMENTS: [
    ["id", "Request ID"],
    ["dateText", "Submitted"],
    ["location", "Location"],
    ["requestedByName", "Requested By"],
    ["materialCode", "Material Code"],
    ["materialName", "Material Name"],
    ["systemQuantity", "System Qty"],
    ["physicalQuantity", "Physical Qty"],
    ["difference", "Difference"],
    ["unit", "Unit"],
    ["reason", "Reason"],
    ["status", "Status"],
    ["reviewedByName", "Reviewed By"],
    ["reviewedDateText", "Reviewed"],
    ["rejectionReason", "Rejection Reason"],
  ],
  TRANSFERS: [
    ["id", "Transfer ID"],
    ["dateText", "Sent"],
    ["fromLocation", "From Location"],
    ["toLocation", "To Location"],
    ["sentByName", "Sent By"],
    ["materialCode", "Material Code"],
    ["materialName", "Material Name"],
    ["quantity", "Quantity"],
    ["unit", "Unit"],
    ["reason", "Reason"],
    ["status", "Status"],
    ["receivedByName", "Received By"],
    ["receivedDateText", "Received"],
    ["issueReason", "Issue Details"],
  ],
};

export function summaryFor(type, rows) {
  const count = (value) => rows.filter((row) => row.status === value).length;
  if (type === "STOCK")
    return [
      ["Stock Records", rows.length, "NEUTRAL"],
      ["Normal Stock", count("NORMAL"), "NORMAL"],
      ["Warning Stock", count("WARNING"), "WARNING"],
      ["Low Stock", count("LOW"), "LOW"],
    ];
  if (["REQUESTS", "ADJUSTMENTS"].includes(type))
    return [
      ["Total Requests", rows.length, "NEUTRAL"],
      ["Pending", count("PENDING"), "WARNING"],
      ["Approved", count("APPROVED"), "NORMAL"],
      ["Rejected", count("REJECTED"), "LOW"],
    ];
  if (type === "TRANSFERS")
    return [
      ["Total Transfers", rows.length, "NEUTRAL"],
      ["In Transit", count("IN_TRANSIT"), "INFO"],
      ["Received", count("RECEIVED"), "NORMAL"],
      ["Issue Reported", count("ISSUE_REPORTED"), "LOW"],
    ];
  return [
    ["Total Transactions", rows.length, "NEUTRAL"],
    [
      "Stock In",
      rows.filter((row) => row.type === "STOCK_IN").length,
      "NORMAL",
    ],
    ["Stock Out", rows.filter((row) => row.type === "STOCK_OUT").length, "LOW"],
    [
      "Other Movements",
      rows.filter((row) => !["STOCK_IN", "STOCK_OUT"].includes(row.type))
        .length,
      "INFO",
    ],
  ];
}
export const dateText = (day) =>
  day ? String(day).split("-").reverse().join("/") : "-";
export function colomboDay(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}
export const timestampText = (value) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
export const displayValue = (value) =>
  value === null || value === undefined || value === ""
    ? "-"
    : typeof value === "number"
      ? new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 }).format(
          value,
        )
      : String(value);