import { useState } from "react";
import { useUsers } from "../../context/UserContext";
import { useInventory } from "../../context/InventoryContext";
import { useWarehouseStock } from "../../context/WarehouseStockContext";
import { useMaterialRequests } from "../../context/MaterialRequestContext";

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

const COLUMNS = {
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

const inputClass =
  "h-[45px] w-full min-w-0 rounded-lg border border-[var(--border)] bg-white px-3 text-[13px] text-[var(--dark)] outline-none focus:border-[#2563EB]";

const labelClass =
  "mb-2 block text-[13px] font-medium text-[var(--dark)]";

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

function localDay(value) {
  if (!value) return "";

  if (validDate(String(value))) {
    return String(value);
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function displayDate(value) {
  const day = localDay(value);

  if (!day) return "-";

  const [year, month, date] = day.split("-");

  return `${date}/${month}/${year}`;
}

function displayValue(value) {
  if (value === null || value === undefined || value === "") {
    return "-";
  }

  if (typeof value === "number") {
    return Number.isFinite(value)
      ? value.toLocaleString("en-GB", {
          maximumFractionDigits: 10,
        })
      : "-";
  }

  return String(value);
}

function buildSummary(type, rows) {
  const countStatus = (status) =>
    rows.filter((row) => row.status === status).length;

  if (type === "STOCK") {
    return [
      ["Stock Records", rows.length, "text-[#102040]"],
      ["Normal Stock", countStatus("NORMAL"), "text-green-700"],
      ["Warning Stock", countStatus("WARNING"), "text-amber-600"],
      ["Low Stock", countStatus("LOW"), "text-red-600"],
    ];
  }

  if (type === "REQUESTS" || type === "ADJUSTMENTS") {
    return [
      ["Total Requests", rows.length, "text-[#102040]"],
      ["Pending", countStatus("PENDING"), "text-amber-600"],
      ["Approved", countStatus("APPROVED"), "text-green-700"],
      ["Rejected", countStatus("REJECTED"), "text-red-600"],
    ];
  }

  if (type === "TRANSFERS") {
    return [
      ["Total Transfers", rows.length, "text-[#102040]"],
      ["In Transit", countStatus("IN_TRANSIT"), "text-blue-600"],
      ["Received", countStatus("RECEIVED"), "text-green-700"],
      ["Issue Reported", countStatus("ISSUE_REPORTED"), "text-red-600"],
    ];
  }

  return [
    ["Total Transactions", rows.length, "text-[#102040]"],
    [
      "Stock In",
      rows.filter((row) => row.type === "STOCK_IN").length,
      "text-green-700",
    ],
    [
      "Stock Out",
      rows.filter((row) => row.type === "STOCK_OUT").length,
      "text-red-600",
    ],
    [
      "Other Movements",
      rows.filter(
        (row) => !["STOCK_IN", "STOCK_OUT"].includes(row.type)
      ).length,
      "text-blue-600",
    ],
  ];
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

function ReportContent({ Layout, role, user }) {
  const { materials, locations } = useInventory();

  const {
    warehouseStock,
    transactions,
    adjustmentRequests,
    stockTransfers,
    storageError,
  } = useWarehouseStock();

  const {
    requests,
    loadError: requestLoadError,
  } = useMaterialRequests();

  const [filters, setFilters] = useState(initialFilters);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);

  const isAdmin = role === "ADMIN";

  const assignedLocation = (locations ?? []).find(
    (location) => location.code === user?.assignedLocation
  );

  // Only Admin and Store Manager accounts can use this screen.
  const authorized =
    Boolean(user?.id) &&
    ["ADMIN", "STORE_MANAGER"].includes(role) &&
    user.role === role &&
    (isAdmin || Boolean(assignedLocation));

  const selectedType = filters.report;
  const hasDates = selectedType !== "STOCK";
  const statusOptions = STATUS_OPTIONS[selectedType] ?? [];

  const effectiveLocation = isAdmin
    ? filters.location
    : user?.assignedLocation;

  const showDirection =
    selectedType === "TRANSFERS" &&
    effectiveLocation !== "ALL";

  const sourceError =
    selectedType === "REQUESTS"
      ? requestLoadError
      : storageError;

  function locationText(code) {
    const location = (locations ?? []).find(
      (item) => item.code === code
    );

    return location
      ? `${location.code} - ${location.name}`
      : code || "-";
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
    } else {
      setFilters((previous) => ({
        ...previous,
        [name]: value,
        ...(name === "location"
          ? { direction: "ALL" }
          : {}),
      }));

      setDirty(true);
    }

    setError("");
  }

  function clearFilters() {
    setFilters({
      ...initialFilters(),
      report: filters.report,
    });

    setPreview(null);
    setDirty(false);
    setError("");
  }

  function prepareRows(type) {
    function masterMaterial(code) {
      return (materials ?? []).find(
        (material) =>
          String(material.code ?? material.materialCode) ===
          String(code)
      );
    }

    if (type === "STOCK") {
      return (warehouseStock ?? []).map((stock) => {
        const material = masterMaterial(stock.materialCode);

        const minimum = Number(
          material?.minimumStockLevel ??
            material?.minStockLevel ??
            material?.minimumStock ??
            stock.minimumStockLevel ??
            0
        );

        const quantity = Number(stock.quantity);

        const status =
          quantity > minimum
            ? "NORMAL"
            : quantity === minimum
              ? "WARNING"
              : "LOW";

        return {
          locationCode: stock.locationCode,
          location: locationText(stock.locationCode),
          materialCode: stock.materialCode,
          materialName:
            material?.name ??
            material?.materialName ??
            stock.materialName ??
            stock.materialCode,
          quantity,
          unit: material?.unit ?? stock.unit,
          minimum,
          status,
          day: "",
        };
      });
    }

    if (type === "TRANSACTIONS") {
      return (transactions ?? []).map((transaction) => ({
        ...transaction,
        day: localDay(transaction.date || transaction.createdAt),
        dateText: displayDate(
          transaction.date || transaction.createdAt
        ),
        location: locationText(transaction.locationCode),
        typeText:
          TRANSACTION_TYPES[transaction.type] ||
          transaction.type,
      }));
    }

    if (type === "REQUESTS") {
      return (requests ?? []).map((request) => ({
        ...request,
        day: localDay(
          request.submittedDate || request.createdAt
        ),
        dateText: displayDate(
          request.submittedDate || request.createdAt
        ),
        location: locationText(request.locationCode),
        requiredDateText: displayDate(request.requiredDate),
      }));
    }

    if (type === "ADJUSTMENTS") {
      return (adjustmentRequests ?? []).map((request) => ({
        ...request,
        day: localDay(
          request.submittedDate || request.createdAt
        ),
        dateText: displayDate(
          request.submittedDate || request.createdAt
        ),
        location: locationText(request.locationCode),
        difference:
          Number(request.physicalQuantity) -
          Number(request.systemQuantity),
        reviewedDateText: displayDate(request.reviewedAt),
      }));
    }

    return (stockTransfers ?? []).map((transfer) => ({
      ...transfer,
      day: localDay(transfer.sentDate || transfer.sentAt),
      dateText: displayDate(
        transfer.sentDate || transfer.sentAt
      ),
      fromLocation: locationText(transfer.fromLocationCode),
      toLocation: locationText(transfer.toLocationCode),
      receivedDateText: displayDate(transfer.receivedAt),
    }));
  }

  function generateReport(event) {
    event.preventDefault();
    setError("");

    if (!authorized) {
      setError("You do not have permission to generate reports.");
      return;
    }

    if (!Object.hasOwn(REPORT_NAMES, selectedType)) {
      setError("Select a valid report type.");
      return;
    }

    if (sourceError) {
      setError(sourceError);
      return;
    }

    if (
      isAdmin &&
      filters.location !== "ALL" &&
      !(locations ?? []).some(
        (location) => location.code === filters.location
      )
    ) {
      setError("Select a valid storage location.");
      return;
    }

    if (hasDates) {
      if (
        (filters.fromDate && !validDate(filters.fromDate)) ||
        (filters.toDate && !validDate(filters.toDate))
      ) {
        setError("Select valid dates.");
        return;
      }

      if (
        filters.fromDate &&
        filters.toDate &&
        filters.fromDate > filters.toDate
      ) {
        setError("From Date cannot be later than To Date.");
        return;
      }
    }

    const query = filters.search.trim().toLowerCase();

    const rows = prepareRows(selectedType)
      .filter((row) => {
        if (selectedType === "TRANSFERS") {
          // Include transfers entering or leaving the allowed location.
          if (
            effectiveLocation !== "ALL" &&
            row.fromLocationCode !== effectiveLocation &&
            row.toLocationCode !== effectiveLocation
          ) {
            return false;
          }

          if (
            effectiveLocation !== "ALL" &&
            filters.direction === "OUTGOING" &&
            row.fromLocationCode !== effectiveLocation
          ) {
            return false;
          }

          if (
            effectiveLocation !== "ALL" &&
            filters.direction === "INCOMING" &&
            row.toLocationCode !== effectiveLocation
          ) {
            return false;
          }
        } else if (
          effectiveLocation !== "ALL" &&
          row.locationCode !== effectiveLocation
        ) {
          return false;
        }

        if (
          query &&
          !String(row.materialCode ?? "")
            .toLowerCase()
            .includes(query) &&
          !String(row.materialName ?? "")
            .toLowerCase()
            .includes(query)
        ) {
          return false;
        }

        if (
          hasDates &&
          filters.fromDate &&
          (!row.day || row.day < filters.fromDate)
        ) {
          return false;
        }

        if (
          hasDates &&
          filters.toDate &&
          (!row.day || row.day > filters.toDate)
        ) {
          return false;
        }

        if (
          statusOptions.length > 0 &&
          filters.status !== "ALL" &&
          row.status !== filters.status
        ) {
          return false;
        }

        if (
          selectedType === "TRANSACTIONS" &&
          filters.transactionType !== "ALL" &&
          row.type !== filters.transactionType
        ) {
          return false;
        }

        return true;
      })
      .sort((a, b) => {
        if (selectedType === "STOCK") {
          return (
            String(a.locationCode).localeCompare(
              String(b.locationCode)
            ) ||
            String(a.materialCode).localeCompare(
              String(b.materialCode)
            )
          );
        }

        return (
          String(b.day).localeCompare(String(a.day)) ||
          String(b.id).localeCompare(String(a.id))
        );
      });

    const filterDetails = [
      `Location: ${
        effectiveLocation === "ALL"
          ? "All Locations"
          : locationText(effectiveLocation)
      }`,
    ];

    if (hasDates) {
      filterDetails.push(
        `Date Range: ${
          filters.fromDate
            ? displayDate(filters.fromDate)
            : "Any date"
        } to ${
          filters.toDate
            ? displayDate(filters.toDate)
            : "Any date"
        }`
      );
    } else {
      filterDetails.push("Stock balance at generation time");
    }

    if (query) {
      filterDetails.push(`Material: ${filters.search.trim()}`);
    }

    if (statusOptions.length > 0) {
      filterDetails.push(
        `Status: ${
          filters.status === "ALL"
            ? "All Statuses"
            : STATUS_LABELS[filters.status]
        }`
      );
    }

    if (selectedType === "TRANSACTIONS") {
      filterDetails.push(
        `Type: ${
          filters.transactionType === "ALL"
            ? "All Types"
            : TRANSACTION_TYPES[filters.transactionType]
        }`
      );
    }

    if (showDirection) {
      filterDetails.push(
        `Direction: ${
          filters.direction === "ALL"
            ? "Incoming & Outgoing"
            : filters.direction === "INCOMING"
              ? "Incoming"
              : "Outgoing"
        }`
      );
    }

    const columns = COLUMNS[selectedType].map(
      ([key, label]) => [key, label]
    );

    // Keep the generated preview as a snapshot.
    const snapshotRows = rows.map((row) =>
      Object.fromEntries(
        columns.map(([key]) => [key, row[key] ?? ""])
      )
    );

    setPreview({
      title: REPORT_NAMES[selectedType],
      generatedAt: new Date().toLocaleString("en-GB"),
      generatedBy: user.fullName || user.username || user.id,
      columns,
      rows: snapshotRows,
      summary: buildSummary(selectedType, rows),
      filterDetails,
    });

    setDirty(false);
  }

  if (!authorized) {
    return (
      <Layout>
        <div className="rounded-xl border border-[var(--border)] bg-white p-6 shadow-sm">
          <h1 className="text-[22px] font-semibold text-[var(--dark)]">
            Reports Unavailable
          </h1>

          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            Reports are available to administrators and store
            managers only. Store managers must have a valid
            assigned storage location.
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
                className={inputClass}
              >
                {Object.entries(REPORT_NAMES).map(
                  ([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="report-location"
                className={labelClass}
              >
                Storage Location
              </label>

              {isAdmin ? (
                <select
                  id="report-location"
                  name="location"
                  value={filters.location}
                  onChange={updateFilters}
                  className={inputClass}
                >
                  <option value="ALL">All Locations</option>

                  {(locations ?? []).map((location) => (
                    <option
                      key={location.code}
                      value={location.code}
                    >
                      {location.code} - {location.name}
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
              <label
                htmlFor="report-search"
                className={labelClass}
              >
                Material Code / Name
              </label>

              <input
                id="report-search"
                type="search"
                name="search"
                value={filters.search}
                onChange={updateFilters}
                placeholder="Search material code or name..."
                className={inputClass}
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-end gap-4">
            {hasDates && (
              <>
                <div className="min-w-[160px] flex-1">
                  <label
                    htmlFor="report-from"
                    className={labelClass}
                  >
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
                    className={inputClass}
                  />
                </div>

                <div className="min-w-[160px] flex-1">
                  <label
                    htmlFor="report-to"
                    className={labelClass}
                  >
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
                    className={inputClass}
                  />
                </div>
              </>
            )}

            {statusOptions.length > 0 && (
              <div className="min-w-[160px] flex-1">
                <label
                  htmlFor="report-status"
                  className={labelClass}
                >
                  {selectedType === "STOCK"
                    ? "Stock Status"
                    : "Status"}
                </label>

                <select
                  id="report-status"
                  name="status"
                  value={filters.status}
                  onChange={updateFilters}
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
                <label
                  htmlFor="report-transaction-type"
                  className={labelClass}
                >
                  Transaction Type
                </label>

                <select
                  id="report-transaction-type"
                  name="transactionType"
                  value={filters.transactionType}
                  onChange={updateFilters}
                  className={inputClass}
                >
                  <option value="ALL">All Types</option>

                  {Object.entries(TRANSACTION_TYPES).map(
                    ([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    )
                  )}
                </select>
              </div>
            )}

            {showDirection && (
              <div className="min-w-[170px] flex-1">
                <label
                  htmlFor="report-direction"
                  className={labelClass}
                >
                  Transfer Direction
                </label>

                <select
                  id="report-direction"
                  name="direction"
                  value={filters.direction}
                  onChange={updateFilters}
                  className={inputClass}
                >
                  <option value="ALL">
                    Incoming & Outgoing
                  </option>
                  <option value="INCOMING">Incoming</option>
                  <option value="OUTGOING">Outgoing</option>
                </select>
              </div>
            )}

            <div className="ml-auto flex items-center gap-3">
              <button
                type="submit"
                disabled={Boolean(sourceError)}
                className="h-[45px] whitespace-nowrap rounded-lg bg-[#2563EB] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Generate Report
              </button>

              <button
                type="button"
                onClick={clearFilters}
                className="h-[45px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[#EAF2FE] px-4 text-[13px] font-medium text-[#315B91] transition-colors hover:bg-[#DCE9FC]"
              >
                Clear Filters
              </button>
            </div>
          </div>

          {(error || sourceError) && (
            <p
              role="alert"
              className="mt-4 text-[13px] text-red-600"
            >
              {error || sourceError}
            </p>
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
              disabled
              title="PDF download will be enabled when the backend is connected."
              className="flex h-[45px] cursor-not-allowed items-center gap-2 rounded-lg bg-[#F20D24] px-5 text-[13px] font-semibold text-white opacity-50"
            >
              <DownloadIcon />
              Download PDF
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
              {dirty && (
                <p
                  role="status"
                  className="mt-4 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-800"
                >
                  Filters have changed. Click Generate Report
                  to update the preview.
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
                      Generated: {preview.generatedAt}
                    </p>

                    <p className="mt-1 text-[12px] text-[var(--secondary)]">
                      Generated by: {preview.generatedBy}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {preview.summary.map(
                  ([label, value, color]) => (
                    <div
                      key={label}
                      className="rounded-xl border border-[var(--border)] bg-[#FAFCFF] p-4"
                    >
                      <p className="text-[13px] text-[var(--secondary)]">
                        {label}
                      </p>

                      <p
                        className={`mt-2 text-[28px] font-semibold ${color}`}
                      >
                        {value}
                      </p>
                    </div>
                  )
                )}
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
                            ) : key === "difference" ? (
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
                {preview.rows.length === 0
                  ? "Showing 0 records."
                  : `Showing 1–${preview.rows.length} of ${preview.rows.length} records.`}
              </p>

              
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