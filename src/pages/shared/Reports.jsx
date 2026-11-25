import { useCallback, useEffect, useRef, useState } from "react";
import { useUsers } from "../../context/UserContext";
import { api, apiFile } from "../../services/api";
const REPORT_NAMES = {
  STOCK: "Current Stock Report",
  TRANSACTIONS: "Stock Transaction Report",
  REQUESTS: "Material Requests Report",
  ADJUSTMENTS: "Stock Adjustment Requests Report",
  TRANSFERS: "Stock Transfer Report",
};
const STATUS_LABELS = {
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
const STATUS_CLASSES = {
  NORMAL: "bg-green-50 text-green-700",
  WARNING: "bg-amber-50 text-amber-700",
  LOW: "bg-red-50 text-red-600",
  PENDING: "bg-amber-50 text-amber-700",
  APPROVED: "bg-green-50 text-green-700",
  REJECTED: "bg-red-50 text-red-600",
  IN_TRANSIT: "bg-blue-50 text-blue-700",
  RECEIVED: "bg-green-50 text-green-700",
  ISSUE_REPORTED: "bg-red-50 text-red-600",
};
const TRANSACTION_TYPES = {
  STOCK_IN: "Stock In",
  STOCK_OUT: "Stock Out",
  ADJUSTMENT: "Adjustment",
  TRANSFER_OUT: "Transfer Out",
  TRANSFER_IN: "Transfer In",
};
const STATUS_OPTIONS = {
  STOCK: ["NORMAL", "WARNING", "LOW"],
  REQUESTS: ["PENDING", "APPROVED", "REJECTED"],
  ADJUSTMENTS: ["PENDING", "APPROVED", "REJECTED"],
  TRANSFERS: ["IN_TRANSIT", "RECEIVED", "ISSUE_REPORTED"],
};
const inputClass =
  "h-[45px] w-full min-w-0 rounded-lg border border-[var(--border)] bg-white px-3 text-[13px] text-[var(--dark)] outline-none focus:border-[#2563EB]";
const labelClass = "mb-2 block text-[13px] font-medium text-[var(--dark)]";
function initialFilters() {
  return {
    report: "STOCK",
    location: "ALL",
    search: "",
    fromDate: "",
    toDate: "",
    status: "ALL",
    transactionType: "ALL",
    direction: "ALL",
  };
}
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}
function displayValue(value) {
  if (value === null || value === undefined || value === "") {
    return "-";
  }
  if (typeof value === "number") {
    return Number.isFinite(value)
      ? value.toLocaleString("en-GB", {
          maximumFractionDigits: 3,
        })
      : "-";
  }
  return String(value);
}
function DownloadIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 16v4h14v-4" />
    </svg>
  );
}

const SUMMARY_COLORS = {
  NEUTRAL: "text-[#102040]",
  NORMAL: "text-green-700",
  WARNING: "text-amber-600",
  LOW: "text-red-600",
  INFO: "text-blue-600",
};
const timestamp = (value) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Colombo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
function ReportContent({ Layout, role, user }) {
  const [filters, setFilters] = useState(initialFilters),
    [preview, setPreview] = useState(null),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false);
  const [locations, setLocations] = useState([]),
    [optionsLoading, setOptionsLoading] = useState(true),
    [optionsError, setOptionsError] = useState("");
  const [generating, setGenerating] = useState(false),
    [downloading, setDownloading] = useState(false),
    [paging, setPaging] = useState(false),
    [invalidSnapshot, setInvalidSnapshot] = useState(false);
  const alive = useRef(true),
    serial = useRef(0),
    request = useRef(null),
    timer = useRef(null),
    saving = useRef(false);
  const isAdmin = role === "ADMIN",
    basicAccess =
      Boolean(user?.id) &&
      ["ADMIN", "STORE_MANAGER"].includes(role) &&
      user.role === role;
  const assignedLocation = locations.find(
    (item) => item.code === user?.assignedLocation && item.isActive,
  );
  const authorized = basicAccess && (isAdmin || Boolean(assignedLocation));
  const busy = generating || downloading || paging;
  const selectedType = filters.report,
    hasDates = selectedType !== "STOCK",
    statusOptions = STATUS_OPTIONS[selectedType] ?? [];
  const effectiveLocation = isAdmin ? filters.location : user?.assignedLocation;
  const showDirection =
    selectedType === "TRANSFERS" && effectiveLocation !== "ALL";
  const loadOptions = useCallback(
    async (signal) => {
      if (!basicAccess) {
        setOptionsLoading(false);
        return;
      }
      setOptionsLoading(true);
      setOptionsError("");
      try {
        const result = await api("/reports/options", { signal });
        if (alive.current && !signal?.aborted) setLocations(result.locations);
      } catch (err) {
        if (alive.current && err.name !== "AbortError")
          setOptionsError(err.message);
      } finally {
        if (alive.current && !signal?.aborted) setOptionsLoading(false);
      }
    },
    [basicAccess],
  );
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController(),
      startup = setTimeout(() => loadOptions(controller.signal), 0);
    return () => {
      alive.current = false;
      controller.abort();
      clearTimeout(startup);
      request.current?.abort();
      clearTimeout(timer.current);
    };
  }, [loadOptions]);
  useEffect(() => {
    if (!preview) return;
    const expire = setTimeout(
      () => setInvalidSnapshot(true),
      Math.max(0, new Date(preview.expiresAt).getTime() - Date.now()),
    );
    return () => clearTimeout(expire);
  }, [preview]);
  function locationText(code) {
    const location = locations.find((item) => item.code === code);
    return location ? `${location.code} - ${location.name}` : code || "-";
  }
  function updateFilters(event) {
    const { name, value } = event.target;
    if (name === "report") {
      setFilters((previous) => ({
        ...initialFilters(),
        report: value,
        location: previous.location,
      }));
      setPreview(null);
      setDirty(false);
      setInvalidSnapshot(false);
    } else {
      setFilters((previous) => ({
        ...previous,
        [name]: value,
        ...(name === "location" ? { direction: "ALL" } : {}),
      }));
      setDirty(Boolean(preview));
    }
    setError("");
  }
  function clearFilters() {
    setFilters({ ...initialFilters(), report: filters.report });
    setPreview(null);
    setDirty(false);
    setInvalidSnapshot(false);
    setError("");
  }
  function cancelRequest() {
    ++serial.current;
    request.current?.abort();
    clearTimeout(timer.current);
    saving.current = false;
    setGenerating(false);
    setPaging(false);
    setDownloading(false);
    setError("Request cancelled. You can try again.");
  }
  function begin() {
    if (saving.current) return null;
    saving.current = true;
    const controller = new AbortController(),
      number = ++serial.current;
    request.current = controller;
    timer.current = setTimeout(() => controller.abort(), 60000);
    return { controller, number };
  }
  function handleError(err) {
    if (
      ["REPORT_EXPIRED", "REPORT_NOT_FOUND", "REPORT_UNREADABLE"].includes(
        err.code,
      )
    )
      setInvalidSnapshot(true);
    setError(
      err.name === "AbortError"
        ? "The request timed out. Please try again."
        : err.message || "Report request failed.",
    );
  }
  function finish(operation) {
    if (alive.current && operation.number === serial.current) {
      clearTimeout(timer.current);
      saving.current = false;
      setGenerating(false);
      setPaging(false);
      setDownloading(false);
    }
  }
  async function generateReport(event) {
    event.preventDefault();
    setError("");
    if (!authorized || saving.current) return;
    if (
      hasDates &&
      ((filters.fromDate && !validDate(filters.fromDate)) ||
        (filters.toDate && !validDate(filters.toDate)))
    ) {
      setError("Select valid dates.");
      return;
    }
    if (
      hasDates &&
      filters.fromDate &&
      filters.toDate &&
      filters.fromDate > filters.toDate
    ) {
      setError("From Date cannot be later than To Date.");
      return;
    }
    const operation = begin();
    if (!operation) return;
    setGenerating(true);
    try {
      const result = await api("/reports", {
        method: "POST",
        body: filters,
        signal: operation.controller.signal,
      });
      if (alive.current && operation.number === serial.current) {
        setPreview(result.report);
        setDirty(false);
        setInvalidSnapshot(false);
      }
    } catch (err) {
      if (alive.current && operation.number === serial.current)
        handleError(err);
    } finally {
      finish(operation);
    }
  }
  async function loadPage(page) {
    if (!preview || dirty || invalidSnapshot) return;
    const operation = begin();
    if (!operation) return;
    setPaging(true);
    setError("");
    try {
      const result = await api(
        `/reports/${encodeURIComponent(preview.id)}?page=${page}`,
        { signal: operation.controller.signal },
      );
      if (alive.current && operation.number === serial.current)
        setPreview(result.report);
    } catch (err) {
      if (alive.current && operation.number === serial.current)
        handleError(err);
    } finally {
      finish(operation);
    }
  }
  async function downloadPdf() {
    if (!preview || dirty || invalidSnapshot) return;
    const operation = begin();
    if (!operation) return;
    setDownloading(true);
    setError("");
    try {
      const result = await apiFile(
        `/reports/${encodeURIComponent(preview.id)}/pdf`,
        { signal: operation.controller.signal },
      );
      if (alive.current && operation.number === serial.current) {
        const url = URL.createObjectURL(result.blob),
          anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = result.filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (err) {
      if (alive.current && operation.number === serial.current)
        handleError(err);
    } finally {
      finish(operation);
    }
  }
  if (!basicAccess || (!optionsLoading && !optionsError && !authorized)) {
    return (
      <Layout>
        <div className="rounded-xl border border-[var(--border)] bg-white p-6 shadow-sm">
          <h1 className="text-[22px] font-semibold text-[var(--dark)]">
            Reports Unavailable
          </h1>
          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            Reports are available to administrators and store managers only.
            Store managers must have a valid assigned storage location.
          </p>
        </div>
      </Layout>
    );
  }
  return (
    <Layout>
      <div className="w-full pb-8">
        <h1 className="text-[32px] font-semibold text-[var(--dark)]">
          Reports
        </h1>
        <p className="mt-1 text-[14px] text-[var(--secondary)]">
          {isAdmin
            ? "Generate inventory reports across all storage locations."
            : "Generate inventory reports for your assigned storage location."}
        </p>
        {optionsLoading && (
          <p role="status" className="mt-4 text-[13px] text-[var(--secondary)]">
            Loading report locations…
          </p>
        )}
        {optionsError && (
          <div
            role="alert"
            className="mt-4 rounded-lg bg-red-50 p-4 text-[13px] text-red-700"
          >
            <p>{optionsError}</p>
            <button
              type="button"
              onClick={() => loadOptions()}
              className="mt-2 rounded-md bg-white px-3 py-2"
            >
              Retry locations
            </button>
          </div>
        )}
        {/* Filters */}
        <form
          onSubmit={generateReport}
          className="mt-6 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="min-w-0">
              <label htmlFor="report-type" className={labelClass}>
                Report Type
              </label>
              <select
                id="report-type"
                name="report"
                value={selectedType}
                onChange={updateFilters}
                disabled={busy || optionsLoading || Boolean(optionsError)}
                className={inputClass}
              >
                {Object.entries(REPORT_NAMES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor="report-location" className={labelClass}>
                Storage Location
              </label>
              {isAdmin ? (
                <select
                  id="report-location"
                  name="location"
                  value={filters.location}
                  onChange={updateFilters}
                  disabled={busy || optionsLoading || Boolean(optionsError)}
                  className={inputClass}
                >
                  <option value="ALL">All Locations</option>
                  {(locations ?? []).map((location) => (
                    <option key={location.code} value={location.code}>
                      {location.code} - {location.name}
                      {location.isActive ? "" : " (Inactive)"}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="report-location"
                  type="text"
                  value={locationText(user.assignedLocation)}
                  readOnly
                  className={`${inputClass} !bg-[#F3F6FA]`}
                />
              )}
            </div>
            <div className="min-w-0">
              <label htmlFor="report-search" className={labelClass}>
                Material Code / Name
              </label>
              <input
                id="report-search"
                type="search"
                name="search"
                value={filters.search}
                onChange={updateFilters}
                placeholder="Search material code or name..."
                disabled={busy || optionsLoading || Boolean(optionsError)}
                className={inputClass}
              />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-4">
            {hasDates && (
              <>
                <div className="min-w-[160px] flex-1">
                  <label htmlFor="report-from" className={labelClass}>
                    {selectedType === "TRANSFERS"
                      ? "Sent From"
                      : selectedType === "TRANSACTIONS"
                        ? "From Date"
                        : "Submitted From"}
                  </label>
                  <input
                    id="report-from"
                    type="date"
                    name="fromDate"
                    value={filters.fromDate}
                    onChange={updateFilters}
                    disabled={busy || optionsLoading || Boolean(optionsError)}
                    className={inputClass}
                  />
                </div>
                <div className="min-w-[160px] flex-1">
                  <label htmlFor="report-to" className={labelClass}>
                    {selectedType === "TRANSFERS"
                      ? "Sent To"
                      : selectedType === "TRANSACTIONS"
                        ? "To Date"
                        : "Submitted To"}
                  </label>
                  <input
                    id="report-to"
                    type="date"
                    name="toDate"
                    value={filters.toDate}
                    onChange={updateFilters}
                    disabled={busy || optionsLoading || Boolean(optionsError)}
                    className={inputClass}
                  />
                </div>
              </>
            )}
            {statusOptions.length > 0 && (
              <div className="min-w-[160px] flex-1">
                <label htmlFor="report-status" className={labelClass}>
                  {selectedType === "STOCK" ? "Stock Status" : "Status"}
                </label>
                <select
                  id="report-status"
                  name="status"
                  value={filters.status}
                  onChange={updateFilters}
                  disabled={busy || optionsLoading || Boolean(optionsError)}
                  className={inputClass}
                >
                  <option value="ALL">All Statuses</option>
                  {statusOptions.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {selectedType === "TRANSACTIONS" && (
              <div className="min-w-[180px] flex-1">
                <label htmlFor="report-transaction-type" className={labelClass}>
                  Transaction Type
                </label>
                <select
                  id="report-transaction-type"
                  name="transactionType"
                  value={filters.transactionType}
                  onChange={updateFilters}
                  disabled={busy || optionsLoading || Boolean(optionsError)}
                  className={inputClass}
                >
                  <option value="ALL">All Types</option>
                  {Object.entries(TRANSACTION_TYPES).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {showDirection && (
              <div className="min-w-[170px] flex-1">
                <label htmlFor="report-direction" className={labelClass}>
                  Transfer Direction
                </label>
                <select
                  id="report-direction"
                  name="direction"
                  value={filters.direction}
                  onChange={updateFilters}
                  disabled={busy || optionsLoading || Boolean(optionsError)}
                  className={inputClass}
                >
                  <option value="ALL">Incoming & Outgoing</option>
                  <option value="INCOMING">Incoming</option>
                  <option value="OUTGOING">Outgoing</option>
                </select>
              </div>
            )}
            <div className="ml-auto flex items-center gap-3">
              <button
                type="submit"
                disabled={
                  busy || optionsLoading || Boolean(optionsError) || !authorized
                }
                className="h-[45px] whitespace-nowrap rounded-lg bg-[#2563EB] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {generating ? "Generating…" : "Generate Report"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={clearFilters}
                className="h-[45px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[#EAF2FE] px-4 text-[13px] font-medium text-[#315B91] transition-colors hover:bg-[#DCE9FC]"
              >
                Clear Filters
              </button>
            </div>
          </div>
          {error && (
            <p role="alert" className="mt-4 text-[13px] text-red-600">
              {error}
            </p>
          )}
          {busy && (
            <div className="mt-4 flex items-center justify-between gap-3 text-[13px] text-[var(--secondary)]">
              <span>
                {downloading
                  ? "Preparing PDF download…"
                  : paging
                    ? "Loading report page…"
                    : "Generating report…"}
              </span>
              <button
                type="button"
                onClick={cancelRequest}
                className="rounded-md bg-[#EAF2FE] px-3 py-2 text-[#315B91]"
              >
                Cancel
              </button>
            </div>
          )}
        </form>
        {/* Preview */}
        <section className="mt-5 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-[22px] font-semibold text-[var(--dark)]">
                Report Preview
              </h2>
              <p className="mt-1 text-[13px] text-[var(--secondary)]">
                {preview
                  ? preview.title
                  : "Select a report and click Generate Report."}
              </p>
            </div>
            <button
              type="button"
              disabled={!preview || dirty || invalidSnapshot || busy}
              onClick={downloadPdf}
              className="flex h-[45px] items-center gap-2 rounded-lg bg-[#F20D24] px-5 text-[13px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              <DownloadIcon />
              {downloading ? "Downloading…" : "Download PDF"}
            </button>
          </div>
          {!preview ? (
            <div className="mt-5 rounded-lg border border-dashed border-[var(--border)] px-5 py-16 text-center">
              <p className="text-[16px] font-medium text-[var(--dark)]">
                No report generated yet
              </p>
              <p className="mt-2 text-[13px] text-[var(--secondary)]">
                Choose your report type and filters above.
              </p>
            </div>
          ) : (
            <>
              {invalidSnapshot && (
                <p
                  role="alert"
                  className="mt-4 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-800"
                >
                  This snapshot is no longer available. Generate a fresh report
                  before downloading.
                </p>
              )}
              {dirty && (
                <p
                  role="status"
                  className="mt-4 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-800"
                >
                  Filters have changed. Click Generate Report to update the
                  preview.
                </p>
              )}
              <div className="mt-5 border-t border-[var(--border)] pt-4">
                <div className="flex flex-wrap justify-between gap-3">
                  <div className="space-y-1">
                    {preview.filterDetails.map((detail) => (
                      <p
                        key={detail}
                        className="text-[12px] text-[var(--secondary)]"
                      >
                        {detail}
                      </p>
                    ))}
                  </div>
                  <div className="text-left sm:text-right">
                    <p className="text-[12px] text-[var(--secondary)]">
                      Generated: {timestamp(preview.generatedAt)}
                    </p>
                    <p className="mt-1 text-[12px] text-[var(--secondary)]">
                      Generated by: {preview.generatedBy}
                    </p>
                  </div>
                </div>
              </div>
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {preview.summary.map(([label, value, color]) => (
                  <div
                    key={label}
                    className="rounded-xl border border-[var(--border)] bg-[#FAFCFF] p-4"
                  >
                    <p className="text-[13px] text-[var(--secondary)]">
                      {label}
                    </p>
                    <p
                      className={`mt-2 text-[28px] font-semibold ${SUMMARY_COLORS[color] || SUMMARY_COLORS.NEUTRAL}`}
                    >
                      {value}
                    </p>
                  </div>
                ))}
              </div>
              <div className="mt-5 max-h-[550px] overflow-auto">
                <table className="w-full min-w-[850px] border-collapse text-left">
                  <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                    <tr>
                      {preview.columns.map(([key, label]) => (
                        <th
                          key={key}
                          scope="col"
                          className="whitespace-nowrap px-4 py-4 text-[12px] font-semibold text-[var(--dark)]"
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((row, index) => (
                      <tr
                        key={index}
                        className="border-b border-[var(--border)] hover:bg-[#F8FAFD]"
                      >
                        {preview.columns.map(([key]) => (
                          <td
                            key={key}
                            className="px-4 py-4 align-top text-[12px] text-[var(--dark)]"
                          >
                            {key === "status" ? (
                              <span
                                className={`inline-flex whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-medium ${
                                  STATUS_CLASSES[row.status] ||
                                  "bg-gray-100 text-gray-700"
                                }`}
                              >
                                {STATUS_LABELS[row.status] ||
                                  displayValue(row.status)}
                              </span>
                            ) : key === "difference" ||
                              (key === "quantity" &&
                                row.type === "ADJUSTMENT") ? (
                              <span
                                className={`whitespace-nowrap font-semibold ${
                                  Number(row[key]) > 0
                                    ? "text-green-700"
                                    : Number(row[key]) < 0
                                      ? "text-red-600"
                                      : ""
                                }`}
                              >
                                {Number(row[key]) > 0 ? "+" : ""}
                                {displayValue(row[key])}
                              </span>
                            ) : (
                              <span
                                className={
                                  [
                                    "reason",
                                    "notes",
                                    "rejectionReason",
                                    "issueReason",
                                  ].includes(key)
                                    ? "block min-w-[180px] max-w-[300px] whitespace-pre-wrap break-words"
                                    : "whitespace-nowrap"
                                }
                              >
                                {displayValue(row[key])}
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {preview.rows.length === 0 && (
                      <tr>
                        <td
                          colSpan={preview.columns.length}
                          className="px-4 py-14 text-center text-[14px] text-[var(--secondary)]"
                        >
                          No records found for the selected filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="mt-4 text-[12px] text-[var(--secondary)]">
                {preview.total === 0
                  ? "Showing 0 records."
                  : `Showing ${(preview.page - 1) * preview.pageSize + 1}–${Math.min(preview.page * preview.pageSize, preview.total)} of ${preview.total} records. PDF includes the full snapshot.`}
              </p>
              {preview.totalPages > 1 && (
                <div className="mt-3 flex items-center justify-end gap-3 text-[13px] text-[var(--dark)]">
                  <button
                    type="button"
                    disabled={
                      busy || dirty || invalidSnapshot || preview.page === 1
                    }
                    onClick={() => loadPage(preview.page - 1)}
                    className="rounded-md border border-[var(--border)] px-3 py-2 disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <span>
                    Page {preview.page} of {preview.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={
                      busy ||
                      dirty ||
                      invalidSnapshot ||
                      preview.page === preview.totalPages
                    }
                    onClick={() => loadPage(preview.page + 1)}
                    className="rounded-md border border-[var(--border)] px-3 py-2 disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </Layout>
  );
}
export default function Reports({ Layout, role }) {
  const { loggedUser } = useUsers();
  // Reset the preview when the account or assigned location changes.
  const sessionKey = [
    loggedUser?.id,
    loggedUser?.role,
    loggedUser?.assignedLocation,
    role,
  ].join(":");
  return (
    <ReportContent
      key={sessionKey}
      Layout={Layout}
      role={role}
      user={loggedUser}
    />
  );
}