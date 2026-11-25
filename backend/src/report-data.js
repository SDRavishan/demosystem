import { z } from "zod";
import { randomUUID } from "node:crypto";
import { ApiError, parse } from "./errors.js";
import { inTransaction } from "./db.js";
import { codeSchema, dateSchema, thousandths } from "./stock-values.js";
import {
  REPORT_NAMES,
  STATUS_LABELS,
  TRANSACTION_TYPES,
  STATUS_OPTIONS,
  COLUMNS,
  REPORT_LIMIT,
  REPORT_TTL_SECONDS,
  REPORTS_PER_USER,
  REPORT_PAGE_SIZE,
  summaryFor,
  dateText,
  colomboDay,
} from "./report-definitions.js";
export const filterSchema = z
  .object({
    report: z.enum([
      "STOCK",
      "TRANSACTIONS",
      "REQUESTS",
      "ADJUSTMENTS",
      "TRANSFERS",
    ]),
    location: z.union([z.literal("ALL"), codeSchema]).default("ALL"),
    search: z.string().trim().max(120).default(""),
    fromDate: z.union([z.literal(""), dateSchema]).default(""),
    toDate: z.union([z.literal(""), dateSchema]).default(""),
    status: z
      .enum([
        "ALL",
        "NORMAL",
        "WARNING",
        "LOW",
        "PENDING",
        "APPROVED",
        "REJECTED",
        "IN_TRANSIT",
        "RECEIVED",
        "ISSUE_REPORTED",
      ])
      .default("ALL"),
    transactionType: z
      .enum([
        "ALL",
        "STOCK_IN",
        "STOCK_OUT",
        "ADJUSTMENT",
        "TRANSFER_OUT",
        "TRANSFER_IN",
      ])
      .default("ALL"),
    direction: z.enum(["ALL", "INCOMING", "OUTGOING"]).default("ALL"),
  })
  .strict()
  .superRefine((f, c) => {
    const issue = (path, message) =>
      c.addIssue({ code: "custom", path: [path], message });
    if (f.fromDate && f.toDate && f.fromDate > f.toDate)
      issue("fromDate", "From Date cannot be later than To Date.");
    if (f.report === "STOCK" && (f.fromDate || f.toDate))
      issue(
        "fromDate",
        "Current stock is a generation-time snapshot; date filters are unavailable.",
      );
    if (
      f.status !== "ALL" &&
      !(STATUS_OPTIONS[f.report] ?? []).includes(f.status)
    )
      issue("status", "Choose a status available for this report.");
    if (f.report !== "TRANSACTIONS" && f.transactionType !== "ALL")
      issue(
        "transactionType",
        "Transaction type is available only for transaction reports.",
      );
    if (f.report !== "TRANSFERS" && f.direction !== "ALL")
      issue("direction", "Direction is available only for transfer reports.");
  });
const locationText = (code, name) => (name ? `${code} - ${name}` : code || "-");
const reportId = z.string().uuid();
export function reportQuery(filters, actor) {
  const values = [],
    clauses = [];
  let select, locationField, dateField, codeField, nameField, order;
  switch (filters.report) {
    case "STOCK":
      select = `SELECT s.location_code, s.material_code, s.quantity, m.name AS material_name, m.unit, m.minimum_stock, l.name AS location_name FROM warehouse_stock s JOIN materials m ON m.code = s.material_code JOIN locations l ON l.code = s.location_code`;
      locationField = "s.location_code";
      codeField = "s.material_code";
      nameField = "m.name";
      order = "s.location_code, s.material_code";
      break;
    case "TRANSACTIONS":
      select = `SELECT t.*, DATE_FORMAT(t.transaction_date, '%Y-%m-%d') AS report_day, l.name AS location_name FROM stock_transactions t JOIN locations l ON l.code = t.location_code`;
      locationField = "t.location_code";
      dateField = "t.transaction_date";
      codeField = "t.material_code";
      nameField = "t.material_name";
      order = "t.transaction_date DESC, t.id DESC";
      break;
    case "REQUESTS":
      select = `SELECT r.*, DATE_FORMAT(r.submitted_date, '%Y-%m-%d') AS report_day, DATE_FORMAT(r.required_date, '%Y-%m-%d') AS required_day FROM material_requests r`;
      locationField = "r.location_code";
      dateField = "r.submitted_date";
      codeField = "r.material_code";
      nameField = "r.material_name";
      order = "r.submitted_date DESC, r.id DESC";
      break;
    case "ADJUSTMENTS":
      select = `SELECT r.*, DATE_FORMAT(r.submitted_date, '%Y-%m-%d') AS report_day FROM stock_adjustment_requests r`;
      locationField = "r.location_code";
      dateField = "r.submitted_date";
      codeField = "r.material_code";
      nameField = "r.material_name";
      order = "r.submitted_date DESC, r.id DESC";
      if (actor.role === "STORE_MANAGER") {
        clauses.push("r.requested_by = ?");
        values.push(actor.id);
      }
      break;
    case "TRANSFERS":
      select = `SELECT r.*, DATE_FORMAT(r.sent_date, '%Y-%m-%d') AS report_day FROM stock_transfers r`;
      dateField = "r.sent_date";
      codeField = "r.material_code";
      nameField = "r.material_name";
      order = "r.sent_date DESC, r.id DESC";
      break;
    default:
      throw new ApiError(400, "VALIDATION_ERROR", "Select a valid report.");
  }
  if (filters.report === "TRANSFERS") {
    if (filters.location !== "ALL") {
      clauses.push("(r.from_location_code = ? OR r.to_location_code = ?)");
      values.push(filters.location, filters.location);
    }
    if (filters.direction !== "ALL") {
      clauses.push(
        filters.direction === "INCOMING"
          ? "r.to_location_code = ?"
          : "r.from_location_code = ?",
      );
      values.push(filters.location);
    }
  } else if (filters.location !== "ALL") {
    clauses.push(`${locationField} = ?`);
    values.push(filters.location);
  }
  if (filters.search) {
    clauses.push(
      `(LOCATE(?, LOWER(${codeField})) > 0 OR LOCATE(?, LOWER(${nameField})) > 0)`,
    );
    values.push(filters.search.toLowerCase(), filters.search.toLowerCase());
  }
  if (dateField) {
    if (filters.fromDate) {
      clauses.push(`${dateField} >= ?`);
      values.push(filters.fromDate);
    }
    if (filters.toDate) {
      clauses.push(`${dateField} <= ?`);
      values.push(filters.toDate);
    }
  }
  if (filters.status !== "ALL") {
    if (filters.report === "STOCK")
      clauses.push(
        {
          NORMAL: "s.quantity > m.minimum_stock",
          WARNING: "s.quantity = m.minimum_stock",
          LOW: "s.quantity < m.minimum_stock",
        }[filters.status],
      );
    else {
      clauses.push("r.status = ?");
      values.push(filters.status);
    }
  }
  if (filters.report === "TRANSACTIONS" && filters.transactionType !== "ALL") {
    clauses.push("t.type = ?");
    values.push(filters.transactionType);
  }
  return {
    sql: `${select} WHERE ${clauses.length ? clauses.join(" AND ") : "1 = 1"} ORDER BY ${order} LIMIT ${REPORT_LIMIT + 1}`,
    values,
  };
}
export function formatReportRows(type, rows) {
  return rows.map((r) => {
    const common = {
      materialCode: r.material_code,
      materialName: r.material_name,
      unit: r.unit,
    };
    if (type === "STOCK")
      return {
        ...common,
        locationCode: r.location_code,
        location: locationText(r.location_code, r.location_name),
        quantity: Number(r.quantity),
        minimum: Number(r.minimum_stock),
        status:
          thousandths(r.quantity) < thousandths(r.minimum_stock)
            ? "LOW"
            : thousandths(r.quantity) === thousandths(r.minimum_stock)
              ? "WARNING"
              : "NORMAL",
      };
    const base = { ...common, dateText: dateText(r.report_day) };
    if (type === "TRANSACTIONS")
      return {
        ...base,
        id: `TXN-${String(r.id).padStart(6, "0")}`,
        type: r.type,
        typeText: TRANSACTION_TYPES[r.type],
        locationCode: r.location_code,
        location: locationText(r.location_code, r.location_name),
        quantity:
          r.type === "ADJUSTMENT"
            ? (thousandths(r.new_quantity) - thousandths(r.previous_quantity)) /
              1000
            : Number(r.quantity),
        notes: r.notes ?? "",
      };
    if (type === "TRANSFERS")
      return {
        ...base,
        id: `TRF-${String(r.id).padStart(6, "0")}`,
        fromLocationCode: r.from_location_code,
        toLocationCode: r.to_location_code,
        fromLocation: locationText(r.from_location_code, r.from_location_name),
        toLocation: locationText(r.to_location_code, r.to_location_name),
        sentByName: r.sent_by_name,
        quantity: Number(r.quantity),
        reason: r.reason,
        status: r.status,
        receivedByName: r.received_by_name ?? "",
        receivedDateText: dateText(colomboDay(r.received_at)),
        issueReason: r.issue_reason ?? "",
      };
    const request = {
      ...base,
      id: `${type === "REQUESTS" ? "REQ" : "ADJ"}-${String(r.id).padStart(6, "0")}`,
      locationCode: r.location_code,
      location: locationText(r.location_code, r.location_name),
      requestedByName: r.requested_by_name,
      reason: r.reason,
      status: r.status,
    };
    if (type === "REQUESTS")
      return {
        ...request,
        quantity: Number(r.quantity),
        requiredDateText: dateText(r.required_day),
      };
    return {
      ...request,
      systemQuantity: Number(r.system_quantity),
      physicalQuantity: Number(r.physical_quantity),
      difference:
        (thousandths(r.physical_quantity) - thousandths(r.system_quantity)) /
        1000,
      reviewedByName: r.reviewed_by_name ?? "",
      reviewedDateText: dateText(colomboDay(r.reviewed_at)),
      rejectionReason: r.rejection_reason ?? "",
    };
  });
}
async function actorForReport(c, requestUser) {
  const [rows] = await c.execute(
    "SELECT id, full_name, username, role, assigned_location, is_active FROM users WHERE id = ? FOR UPDATE",
    [requestUser.id],
  );
  const actor = rows[0];
  if (
    !actor?.is_active ||
    !["ADMIN", "STORE_MANAGER"].includes(actor.role) ||
    actor.role !== requestUser.role ||
    (actor.role === "STORE_MANAGER" &&
      actor.assigned_location !== requestUser.assignedLocation)
  )
    throw new ApiError(
      403,
      "REPORT_ACCESS_CHANGED",
      "Report access changed. Refresh your session.",
    );
  return actor;
}
export async function createReport(db, requestUser, body) {
  const input = parse(filterSchema, body),
    id = randomUUID();
  return inTransaction(db, async (c) => {
    const actor = await actorForReport(c, requestUser),
      filters = { ...input };
    let selectedLocation = null;
    if (actor.role === "STORE_MANAGER") {
      if (
        input.location !== "ALL" &&
        input.location !== actor.assigned_location
      )
        throw new ApiError(
          403,
          "REPORT_LOCATION_FORBIDDEN",
          "Only your assigned location can be reported.",
        );
      filters.location = actor.assigned_location;
    }
    if (filters.location !== "ALL") {
      const [locations] = await c.execute(
        "SELECT code, name, is_active FROM locations WHERE code = ? FOR SHARE",
        [filters.location],
      );
      selectedLocation = locations[0];
      if (
        !selectedLocation ||
        (actor.role === "STORE_MANAGER" && !selectedLocation.is_active)
      )
        throw new ApiError(
          403,
          "REPORT_LOCATION_UNAVAILABLE",
          "The selected storage location is unavailable.",
        );
    }
    if (
      filters.report === "TRANSFERS" &&
      filters.direction !== "ALL" &&
      filters.location === "ALL"
    )
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Select a location before choosing transfer direction.",
      );
    const query = reportQuery(filters, actor),
      [raw] = await c.execute(query.sql, query.values);
    if (raw.length > REPORT_LIMIT)
      throw new ApiError(
        413,
        "REPORT_TOO_LARGE",
        `More than ${REPORT_LIMIT} records match. Narrow the date, location or material filters.`,
      );
    const rows = formatReportRows(filters.report, raw),
      generated = new Date(),
      expires = new Date(generated.getTime() + REPORT_TTL_SECONDS * 1000);
    const details = [
      `Location: ${filters.location === "ALL" ? "All Locations" : locationText(selectedLocation.code, selectedLocation.name)}`,
    ];
    if (filters.report === "STOCK")
      details.push("Stock balance at generation time");
    else
      details.push(
        `Date range: ${filters.fromDate ? dateText(filters.fromDate) : "Any date"} to ${filters.toDate ? dateText(filters.toDate) : "Any date"}`,
      );
    if (filters.search) details.push(`Material code/name: ${filters.search}`);
    if (STATUS_OPTIONS[filters.report])
      details.push(
        `Status: ${filters.status === "ALL" ? "All Statuses" : STATUS_LABELS[filters.status]}`,
      );
    if (filters.report === "TRANSACTIONS")
      details.push(
        `Type: ${filters.transactionType === "ALL" ? "All Types" : TRANSACTION_TYPES[filters.transactionType]}`,
      );
    if (filters.report === "TRANSFERS" && filters.location !== "ALL")
      details.push(
        `Direction: ${filters.direction === "ALL" ? "Incoming & Outgoing" : filters.direction === "INCOMING" ? "Incoming" : "Outgoing"}`,
      );
    if (filters.report === "ADJUSTMENTS" && actor.role === "STORE_MANAGER")
      details.push("Scope: adjustment requests submitted by this account");
    const report = {
      id,
      type: filters.report,
      title: REPORT_NAMES[filters.report],
      generatedAt: generated.toISOString(),
      expiresAt: expires.toISOString(),
      generatedBy: actor.full_name || actor.username,
      columns: COLUMNS[filters.report],
      filterDetails: details,
      summary: summaryFor(filters.report, rows),
      filters,
      total: rows.length,
      rows,
    };
    const json = JSON.stringify(report);
    if (Buffer.byteLength(json, "utf8") > 8 * 1024 * 1024)
      throw new ApiError(
        413,
        "REPORT_TOO_LARGE",
        "Report text is too large. Narrow the filters.",
      );
    await c.execute(
      "DELETE FROM report_snapshots WHERE user_id = ? AND expires_at <= UTC_TIMESTAMP(3)",
      [actor.id],
    );
    const [old] = await c.execute(
      "SELECT id FROM report_snapshots WHERE user_id = ? ORDER BY created_at DESC, id DESC FOR UPDATE",
      [actor.id],
    );
    for (const item of old.slice(REPORTS_PER_USER - 1))
      await c.execute(
        "DELETE FROM report_snapshots WHERE id = ? AND user_id = ?",
        [item.id, actor.id],
      );
    await c.execute(
      `INSERT INTO report_snapshots (id,user_id,actor_role,location_code,report_type,filters_json,report_json,row_count,created_at,expires_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        actor.id,
        actor.role,
        actor.role === "ADMIN" ? null : actor.assigned_location,
        filters.report,
        JSON.stringify(filters),
        json,
        rows.length,
        generated,
        expires,
      ],
    );
    return report;
  });
}
export async function loadReport(db, user, id) {
  parse(reportId, id);
  const [rows] = await db.execute(
    `SELECT p.report_json, (p.expires_at <= UTC_TIMESTAMP(3)) AS expired FROM report_snapshots p
  JOIN users viewer ON viewer.id = p.user_id AND viewer.is_active = 1
  LEFT JOIN locations current_location ON current_location.code = viewer.assigned_location
  WHERE p.id = ? AND p.user_id = ? AND p.actor_role = viewer.role AND
  ((viewer.role = 'ADMIN' AND p.location_code IS NULL) OR
   (viewer.role = 'STORE_MANAGER' AND p.location_code = viewer.assigned_location AND current_location.is_active = 1))`,
    [id, user.id],
  );
  if (!rows[0])
    throw new ApiError(
      404,
      "REPORT_NOT_FOUND",
      "Report is unavailable. Generate it again.",
    );
  if (rows[0].expired)
    throw new ApiError(
      410,
      "REPORT_EXPIRED",
      "This report snapshot expired. Generate a fresh report.",
    );
  let report;
  try {
    report =
      typeof rows[0].report_json === "string"
        ? JSON.parse(rows[0].report_json)
        : rows[0].report_json;
  } catch {
    throw new ApiError(
      500,
      "REPORT_UNREADABLE",
      "Report could not be read. Generate it again.",
    );
  }
  if (
    !report ||
    report.id !== id ||
    !Array.isArray(report.rows) ||
    !REPORT_NAMES[report.type]
  )
    throw new ApiError(
      500,
      "REPORT_UNREADABLE",
      "Report could not be read. Generate it again.",
    );
  return report;
}
export function reportPage(report, page = 1) {
  const pages = Math.max(1, Math.ceil(report.total / REPORT_PAGE_SIZE));
  if (page > pages)
    throw new ApiError(
      400,
      "REPORT_PAGE_OUT_OF_RANGE",
      "Select a valid report page.",
    );
  const { rows, ...meta } = report;
  return {
    ...meta,
    rows: rows.slice((page - 1) * REPORT_PAGE_SIZE, page * REPORT_PAGE_SIZE),
    page,
    pageSize: REPORT_PAGE_SIZE,
    totalPages: pages,
  };
}
export async function reportLocations(db, user) {
  const [rows] = await db.execute(
    `SELECT l.code, l.name, l.is_active FROM locations l JOIN users viewer ON viewer.id = ? AND viewer.is_active = 1
  WHERE viewer.role = 'ADMIN' OR (viewer.role = 'STORE_MANAGER' AND l.code = viewer.assigned_location AND l.is_active = 1) ORDER BY l.code`,
    [user.id],
  );
  return rows.map((row) => ({
    code: row.code,
    name: row.name,
    isActive: Boolean(row.is_active),
  }));
}