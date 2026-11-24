import { useEffect, useMemo, useRef, useState } from "react";

import AdminLayout from "../../layouts/AdminLayout";

import { useUsers } from "../../context/UserContext";
import { useInventory } from "../../context/InventoryContext";
import { useStockAdjustments } from "../../context/StockAdjustmentContext";

const EMPTY_FILTERS = {
  search: "",
  location: "ALL",
  status: "ALL",
  fromDate: "",
  toDate: "",
};

const LABELS = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

const STYLES = {
  PENDING: "bg-amber-50 text-amber-700",
  APPROVED: "bg-green-50 text-green-700",
  REJECTED: "bg-red-50 text-red-600",
};

const inputClass =
  "h-[46px] w-full rounded-lg border border-[var(--border)] " +
  "bg-white px-3 text-[13px] text-[var(--dark)] outline-none " +
  "focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const labelClass = "mb-2 block text-[12px] font-medium text-[var(--dark)]";

const number = (value) =>
  new Intl.NumberFormat("en-GB", {
    maximumFractionDigits: 3,
  }).format(Number(value));

const date = (value) => (value ? value.split("-").reverse().join("/") : "-");

const signed = (value) => `${value > 0 ? "+" : ""}${number(value)}`;

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);

  const result = new Date(0);

  result.setFullYear(year, month - 1, day);

  return (
    result.getFullYear() === year &&
    result.getMonth() === month - 1 &&
    result.getDate() === day
  );
}

function Icon({ children, className = "" }) {
  return (
    <span
      aria-hidden="true"
      className={`material-symbols-outlined ${className}`}
    >
      {children}
    </span>
  );
}

function Badge({ status }) {
  return (
    <span
      className={`inline-flex rounded-full px-3 py-1 text-[12px] font-medium ${
        STYLES[status] || "bg-gray-100 text-gray-700"
      }`}
    >
      {LABELS[status] || status}
    </span>
  );
}

function Detail({ label, children }) {
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[#F8FAFD] p-3">
      <p className="text-[12px] text-[var(--secondary)]">{label}</p>

      <div className="mt-1 break-words text-[13px] font-medium text-[var(--dark)]">
        {children}
      </div>
    </div>
  );
}

// ADMIN REVIEW POPUP
function ReviewModal({
  request,
  locationName,
  review,
  onClose,
  onDecision,
  blocked,
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submitting = useRef(false);
  const dialogRef = useRef(null);
  const reasonRef = useRef(null);

  const pending = request.status === "PENDING";

  useEffect(() => {
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";

    dialogRef.current.querySelector("button")?.focus();

    return () => {
      document.body.style.overflow = overflow;

      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  const close = () => {
    if (!submitting.current) {
      onClose();
    }
  };

  const handleKeys = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }

    if (event.key !== "Tab") {
      return;
    }

    const items = [
      ...dialogRef.current.querySelectorAll(
        "button:not(:disabled), textarea:not(:disabled)",
      ),
    ].filter((item) => item.getClientRects().length);

    const first = items[0];
    const last = items[items.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  const decide = async (decision) => {
    if (submitting.current || !pending || blocked) {
      return;
    }

    setError("");

    if (
      decision === "REJECTED" &&
      (!reason.trim() || reason.trim().length > 500)
    ) {
      setError("Enter a rejection reason between 1 and 500 characters.");

      reasonRef.current?.focus();
      return;
    }

    if (decision === "APPROVED" && !review.canApprove) {
      setError(review.blockReason);
      return;
    }

    submitting.current = true;
    setSaving(true);

    try {
      await onDecision(request.id, decision, reason);
    } catch (err) {
      setError(err.message || "Could not update the request.");

      submitting.current = false;
      setSaving(false);
    }
  };

  const difference = request.difference;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#082332]/45 p-4 sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          close();
        }
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="review-adjustment-title"
        onKeyDown={handleKeys}
        className="my-auto max-h-[calc(100dvh-32px)] w-full max-w-[820px] overflow-y-auto rounded-xl bg-white p-5 shadow-2xl sm:p-7"
      >
        {/* HEADER */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-xl bg-[#FDE7EA]">
              <Icon className="text-[27px] text-[var(--primary)]">tune</Icon>
            </div>

            <div>
              <h2
                id="review-adjustment-title"
                className="text-[21px] font-semibold text-[var(--dark)]"
              >
                Review Stock Adjustment
              </h2>

              <p className="mt-1 text-[13px] text-[var(--secondary)]">
                {request.id}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Badge status={request.status} />

            <button
              type="button"
              onClick={close}
              disabled={saving}
              aria-label="Close review"
              className="rounded p-1 text-[var(--secondary)] hover:bg-[#F4F8FC]"
            >
              <Icon className="text-[24px]">close</Icon>
            </button>
          </div>
        </div>

        {/* DETAILS */}
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Detail label="Requested By">
            {request.requestedByName || request.requestedBy}
          </Detail>

          <Detail label="Storage Location">
            {request.locationCode} - {locationName}
          </Detail>

          <Detail label="Material">
            {request.materialCode} - {request.materialName}
          </Detail>

          <Detail label="Submitted On">{date(request.submittedDate)}</Detail>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Detail label="System Qty at Submission">
            {number(request.systemQuantity)} {request.unit}
          </Detail>

          <Detail label="Current System Qty">
            {review.currentQuantity === null
              ? "Unavailable"
              : `${number(review.currentQuantity)} ${request.unit}`}
          </Detail>

          <Detail label="Physical Qty">
            {number(request.physicalQuantity)} {request.unit}
          </Detail>
        </div>

        {/* DIFFERENCE */}
        <div
          className={`mt-4 rounded-lg border p-4 ${
            difference < 0
              ? "border-red-200 bg-red-50"
              : "border-green-200 bg-green-50"
          }`}
        >
          <p className="text-[13px] font-medium text-[var(--dark)]">
            Adjustment Difference
          </p>

          <div className="mt-1 flex items-center gap-3">
            <strong
              className={`text-[28px] ${
                difference < 0 ? "text-red-600" : "text-green-600"
              }`}
            >
              {signed(difference)} {request.unit}
            </strong>

            <span className="rounded-full bg-white/80 px-3 py-1 text-[12px] text-[var(--dark)]">
              {difference < 0 ? "Decrease" : "Increase"}
            </span>
          </div>

          {pending && (
            <p className="mt-1 text-[12px] text-[var(--secondary)]">
              {review.canApprove
                ? `Approve to update stock from ${number(
                    request.systemQuantity,
                  )} ${request.unit} to ${number(
                    request.physicalQuantity,
                  )} ${request.unit}.`
                : "Approval is blocked until a valid stock count is submitted."}
            </p>
          )}
        </div>

        {/* STORE MANAGER REASON */}
        <div className="mt-4">
          <p className={labelClass}>Store Manager’s Reason</p>

          <p className="whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] p-3 text-[13px] leading-6 text-[var(--dark)]">
            {request.reason}
          </p>
        </div>

        {pending ? (
          <>
            {/* APPROVAL CHECK */}
            <div
              role="status"
              className={`mt-4 flex items-start gap-2 rounded-lg p-3 text-[12px] ${
                review.canApprove
                  ? "bg-green-50 text-green-700"
                  : "bg-amber-50 text-amber-800"
              }`}
            >
              <Icon className="text-[18px]">
                {review.canApprove ? "check_circle" : "warning"}
              </Icon>

              <p>
                {review.canApprove
                  ? "No stock movements since submission. Ready for review."
                  : review.blockReason}
              </p>
            </div>

            {/* REJECTION REASON */}
            <div className="mt-4">
              <label
                htmlFor="adjustment-rejection-reason"
                className={labelClass}
              >
                Rejection Reason (required when rejecting)
              </label>

              <textarea
                ref={reasonRef}
                id="adjustment-rejection-reason"
                rows={3}
                maxLength={500}
                value={reason}
                disabled={saving}
                onChange={(event) => {
                  setReason(event.target.value);

                  setError("");
                }}
                placeholder="Explain why this adjustment cannot be approved..."
                className="w-full resize-y rounded-lg border border-[var(--border)] p-3 text-[13px] text-[var(--dark)] outline-none focus:border-blue-500"
              />

              <p className="mt-1 text-right text-[11px] text-[var(--secondary)]">
                {reason.length}/500
              </p>
            </div>

            <p className="mt-3 flex items-start gap-2 rounded-lg bg-blue-50 p-3 text-[12px] text-blue-700">
              <Icon className="text-[18px]">info</Icon>
              Approval updates current stock and records an adjustment
              transaction.
            </p>
          </>
        ) : (
          <div className="mt-4 rounded-lg bg-[#F4F8FC] p-4 text-[13px] text-[var(--dark)]">
            <p>
              {LABELS[request.status]} by{" "}
              {request.reviewedByName || request.reviewedBy || "Administrator"}
              {request.reviewedAt
                ? ` on ${new Date(request.reviewedAt).toLocaleString("en-GB")}`
                : ""}
              .
            </p>

            {request.rejectionReason && (
              <p className="mt-2 whitespace-pre-wrap break-words">
                <strong>Rejection reason:</strong> {request.rejectionReason}
              </p>
            )}

            {request.appliedTransactionId && (
              <p className="mt-2">
                Adjustment transaction: {request.appliedTransactionId}
              </p>
            )}
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"
          >
            {error}
          </p>
        )}

        {/* BUTTONS */}
        <div className="mt-5 flex flex-col gap-3 border-t border-[var(--border)] pt-5 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            disabled={saving}
            onClick={close}
            className="h-[44px] rounded-lg border border-[var(--border)] px-6 text-[13px] font-medium text-blue-600 hover:bg-blue-50"
          >
            Close
          </button>

          {pending && (
            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                disabled={saving || blocked}
                onClick={() => decide("REJECTED")}
                className="flex h-[44px] items-center justify-center gap-2 rounded-lg border border-red-500 px-5 text-[13px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
              >
                <Icon className="text-[20px]">close</Icon>
                Reject
              </button>

              <button
                type="button"
                disabled={saving || blocked || !review.canApprove}
                onClick={() => decide("APPROVED")}
                className="flex h-[44px] items-center justify-center gap-2 rounded-lg bg-[#16A34A] px-5 text-[13px] font-semibold text-white hover:bg-[#15803D] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Icon className="text-[20px]">check</Icon>

                {saving ? "Saving..." : "Approve Adjustment"}
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

// MAIN ADMIN PAGE
export default function AdjustmentRequests() {
  const { loggedUser } = useUsers();

  const { allLocations: locations } = useInventory();

  const {
    adjustmentRequests,
    getAdjustmentReview,
    reviewAdjustmentRequest,
    storageError,
    adjustmentsLoading,
    refreshAdjustments,
    pendingOperation,
    pendingError,
    operationSaving,
    retryPendingOperation,
  } = useStockAdjustments();

  const [filters, setFilters] = useState({
    ...EMPTY_FILTERS,
  });

  const [applied, setApplied] = useState({
    ...EMPTY_FILTERS,
  });

  const [filterError, setFilterError] = useState("");

  const [selectedId, setSelectedId] = useState(null);

  const [success, setSuccess] = useState("");
  const [page, setPage] = useState(1);
  const [retryError, setRetryError] = useState("");

  const admin = loggedUser?.role === "ADMIN";

  const allRequests = useMemo(
    () =>
      admin
        ? [...adjustmentRequests].sort(
            (a, b) =>
              b.createdAt.localeCompare(a.createdAt) || b.sequence - a.sequence,
          )
        : [],
    [admin, adjustmentRequests],
  );

  const rows = useMemo(() => {
    const query = applied.search.trim().toLowerCase();

    return allRequests.filter((request) => {
      const matchesSearch =
        !query ||
        request.materialCode.toLowerCase().includes(query) ||
        request.materialName.toLowerCase().includes(query);

      const matchesLocation =
        applied.location === "ALL" || request.locationCode === applied.location;

      const matchesStatus =
        applied.status === "ALL" || request.status === applied.status;

      const matchesFrom =
        !applied.fromDate || request.submittedDate >= applied.fromDate;

      const matchesTo =
        !applied.toDate || request.submittedDate <= applied.toDate;

      return (
        matchesSearch &&
        matchesLocation &&
        matchesStatus &&
        matchesFrom &&
        matchesTo
      );
    });
  }, [allRequests, applied]);

  const selected = allRequests.find((request) => request.id === selectedId);

  const locationName = (code) =>
    (locations ?? []).find((location) => location.code === code)?.name ||
    "Location unavailable";

  const change = (event) => {
    const { name, value } = event.target;

    setFilters((old) => ({
      ...old,
      [name]: value,
    }));

    setFilterError("");
  };

  const reset = () => {
    setFilters({ ...EMPTY_FILTERS });
    setApplied({ ...EMPTY_FILTERS });
    setPage(1);
    setFilterError("");
  };

  const search = (event) => {
    event.preventDefault();

    if (
      (filters.fromDate && !validDate(filters.fromDate)) ||
      (filters.toDate && !validDate(filters.toDate))
    ) {
      setFilterError("Select valid submitted dates.");
      return;
    }

    if (
      filters.fromDate &&
      filters.toDate &&
      filters.fromDate > filters.toDate
    ) {
      setFilterError("Submitted From cannot be later than Submitted To.");
      return;
    }

    setFilterError("");
    setApplied({ ...filters });
    setPage(1);
  };

  const decide = async (id, decision, reason) => {
    let request;
    try {
      request = await reviewAdjustmentRequest(id, decision, reason);
    } catch (error) {
      if (error.requestPending) {
        setSelectedId(null);
        return;
      }
      throw error;
    }
    setSelectedId(null);
    setSuccess(
      request.status === "APPROVED"
        ? `${request.id} approved. Stock and transaction history updated (${request.appliedTransactionId}).`
        : `${request.id} rejected. Stock has not changed.`,
    );
  };

  const pages = Math.max(1, Math.ceil(rows.length / 50));
  const currentPage = Math.min(page, pages);
  const pageRows = rows.slice((currentPage - 1) * 50, currentPage * 50);
  const retrySaved = async () => {
    if (operationSaving) return;
    setRetryError("");
    setSuccess("");
    try {
      const request = await retryPendingOperation();
      setSuccess(
        `${request.id} confirmed. Status: ${request.status.toLowerCase()}.`,
      );
    } catch (error) {
      setRetryError(error.message);
    }
  };
  if (!admin) {
    return (
      <AdminLayout>
        <div className="rounded-xl bg-white p-6">
          <h1 className="text-[22px] font-semibold text-[var(--dark)]">
            Access Denied
          </h1>

          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            Sign in as an administrator to review stock adjustments.
          </p>
        </div>
      </AdminLayout>
    );
  }

  const cards = [
    {
      status: "PENDING",
      label: "Pending Requests",
      icon: "schedule",
      style: "bg-amber-50 text-amber-500",
    },
    {
      status: "APPROVED",
      label: "Approved Requests",
      icon: "check_circle",
      style: "bg-green-50 text-green-600",
    },
    {
      status: "REJECTED",
      label: "Rejected Requests",
      icon: "cancel",
      style: "bg-red-50 text-red-500",
    },
  ];

  return (
    <AdminLayout>
      <div className="w-full pb-8">
        <h1 className="text-[30px] font-semibold text-[var(--dark)]">
          Stock Adjustment Requests
        </h1>

        <p className="mt-1 text-[14px] text-[var(--secondary)]">
          Review stock corrections submitted by store managers across all
          locations.
        </p>

        {/* STATUS COUNTS */}
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          {cards.map((card) => (
            <div
              key={card.status}
              className="flex items-center gap-4 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm"
            >
              <div
                className={`flex h-[50px] w-[50px] items-center justify-center rounded-xl ${card.style}`}
              >
                <Icon className="text-[30px]">{card.icon}</Icon>
              </div>

              <div>
                <p className="text-[13px] text-[var(--secondary)]">
                  {card.label}
                </p>

                <p className="mt-1 text-[30px] font-semibold text-[var(--dark)]">
                  {storageError || adjustmentsLoading
                    ? "—"
                    : allRequests.filter(
                        (request) => request.status === card.status,
                      ).length}
                </p>
              </div>
            </div>
          ))}
        </div>

        {success && (
          <div
            role="status"
            className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 p-4 text-[13px] text-green-700"
          >
            <span>{success}</span>

            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setSuccess("")}
            >
              <Icon className="text-[19px]">close</Icon>
            </button>
          </div>
        )}

        {adjustmentsLoading && (
          <p role="status" className="mt-4 text-[13px] text-[var(--secondary)]">
            Refreshing adjustment requests and stock checks…
          </p>
        )}
        {storageError && (
          <div
            role="alert"
            className="mt-5 rounded-lg bg-red-50 p-4 text-[13px] text-red-700"
          >
            <p>{storageError} Previously loaded data may be out of date.</p>
            <button
              type="button"
              onClick={refreshAdjustments}
              className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-white"
            >
              Retry loading
            </button>
          </div>
        )}
        {(pendingOperation || pendingError) && (
          <div
            role="alert"
            className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-[13px] text-amber-900"
          >
            <p className="font-semibold">
              Saved adjustment operation needs confirmation
            </p>
            <p className="mt-2">
              {pendingError ||
                "Resolve the saved operation before entering another request or decision."}
            </p>
            {pendingOperation && (
              <>
                <p className="mt-2">
                  {pendingOperation.kind === "SUBMIT"
                    ? `${pendingOperation.body.materialCode} · counted ${pendingOperation.body.physicalQuantity}`
                    : `${pendingOperation.targetId} · ${pendingOperation.body.status}`}
                </p>
                <button
                  type="button"
                  disabled={operationSaving}
                  onClick={retrySaved}
                  className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50"
                >
                  {operationSaving ? "Confirming…" : "Retry saved operation"}
                </button>
              </>
            )}
            {retryError && <p className="mt-3 text-red-700">{retryError}</p>}
          </div>
        )}

        {/* FILTERS */}
        <form
          onSubmit={search}
          className="mt-6 rounded-xl border border-[var(--border)] bg-white p-4 shadow-sm sm:p-5"
        >
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-[minmax(200px,1.5fr)_minmax(140px,1fr)_minmax(130px,1fr)_minmax(145px,1fr)_minmax(145px,1fr)_auto]">
            <div>
              <label htmlFor="admin-adj-search" className={labelClass}>
                Material Code / Name
              </label>

              <div className="relative">
                <Icon className="pointer-events-none absolute left-3 top-3 text-[21px] text-[var(--secondary)]">
                  search
                </Icon>

                <input
                  id="admin-adj-search"
                  name="search"
                  type="search"
                  value={filters.search}
                  onChange={change}
                  placeholder="Search material code or name..."
                  className={`${inputClass} pl-10`}
                />
              </div>
            </div>

            <div>
              <label htmlFor="admin-adj-location" className={labelClass}>
                Location
              </label>

              <select
                id="admin-adj-location"
                name="location"
                value={filters.location}
                onChange={change}
                className={inputClass}
              >
                <option value="ALL">All Locations</option>

                {(locations ?? []).map((location) => (
                  <option key={location.code} value={location.code}>
                    {location.code} - {location.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="admin-adj-status" className={labelClass}>
                Status
              </label>

              <select
                id="admin-adj-status"
                name="status"
                value={filters.status}
                onChange={change}
                className={inputClass}
              >
                <option value="ALL">All Statuses</option>

                {Object.entries(LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="admin-adj-from" className={labelClass}>
                Submitted From
              </label>

              <input
                id="admin-adj-from"
                name="fromDate"
                type="date"
                value={filters.fromDate}
                onChange={change}
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="admin-adj-to" className={labelClass}>
                Submitted To
              </label>

              <input
                id="admin-adj-to"
                name="toDate"
                type="date"
                value={filters.toDate}
                onChange={change}
                className={inputClass}
              />
            </div>

            <div className="flex h-[46px] items-center gap-3">
              <button
                type="submit"
                className="h-[46px] rounded-lg bg-[#2563EB] px-6 text-[13px] font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Search
              </button>

              <button
                type="button"
                onClick={reset}
                className="h-[46px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[#EAF2FE] px-4 text-[13px] font-medium text-[#315B91] hover:bg-[#DCE9FC]"
              >
                Clear Filters
              </button>
            </div>
          </div>

          {filterError && (
            <p role="alert" className="mt-3 text-[13px] text-red-600">
              {filterError}
            </p>
          )}
        </form>

        {/* REQUEST TABLE */}
        <section className="mt-5 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              Incoming Adjustment Requests
            </h2>

            <span
              aria-live="polite"
              className="rounded-full bg-[#EAF2FE] px-3 py-1 text-[12px] text-[var(--dark)]"
            >
              {rows.length} {rows.length === 1 ? "Request" : "Requests"}
            </span>
          </div>

          <div className="mt-5 max-h-[540px] overflow-auto">
            <table className="w-full min-w-[1350px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Request ID",
                    "Submitted",
                    "Requested By",
                    "Location",
                    "Material",
                    "System Qty",
                    "Physical Qty",
                    "Difference",
                    "Status",
                    "Action",
                  ].map((heading) => (
                    <th
                      key={heading}
                      scope="col"
                      className="whitespace-nowrap px-4 py-4 text-[12px] font-semibold text-[var(--dark)]"
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {pageRows.map((request) => (
                  <tr
                    key={request.id}
                    className="border-b border-[var(--border)] hover:bg-[#F8FAFD]"
                  >
                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {request.id}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {date(request.submittedDate)}
                    </td>

                    <td className="px-4 py-4 text-[12px] text-[var(--dark)]">
                      {request.requestedByName || request.requestedBy}
                    </td>

                    <td className="px-4 py-4 text-[12px] text-[var(--dark)]">
                      <p>{request.locationCode}</p>

                      <p className="mt-1 text-[var(--secondary)]">
                        {locationName(request.locationCode)}
                      </p>
                    </td>

                    <td className="px-4 py-4">
                      <p className="text-[13px] font-medium text-[var(--dark)]">
                        {request.materialName}
                      </p>

                      <p className="mt-1 text-[12px] text-[var(--secondary)]">
                        {request.materialCode}
                      </p>
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {number(request.systemQuantity)} {request.unit}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {number(request.physicalQuantity)} {request.unit}
                    </td>

                    <td
                      className={`whitespace-nowrap px-4 py-4 text-[12px] font-semibold ${
                        request.difference < 0
                          ? "text-red-600"
                          : "text-green-600"
                      }`}
                    >
                      {signed(request.difference)} {request.unit}
                    </td>

                    <td className="px-4 py-4">
                      <Badge status={request.status} />
                    </td>

                    <td className="px-4 py-4">
                      <button
                        type="button"
                        disabled={Boolean(storageError)}
                        aria-label={`View ${request.id}`}
                        onClick={() => {
                          setSuccess("");
                          setSelectedId(request.id);
                        }}
                        className="inline-flex items-center gap-2 rounded-lg border border-blue-200 px-3 py-2 text-[12px] font-medium text-blue-600 hover:bg-blue-50 disabled:opacity-50"
                      >
                        <Icon className="text-[18px]">visibility</Icon>
                        View
                      </button>
                    </td>
                  </tr>
                ))}

                {!rows.length && (
                  <tr>
                    <td colSpan={10} className="px-4 py-14 text-center">
                      <Icon className="text-[40px] text-[#A8B7CC]">
                        inventory
                      </Icon>

                      <p className="mt-3 text-[15px] font-medium text-[var(--dark)]">
                        {storageError
                          ? "Requests unavailable"
                          : allRequests.length
                            ? "No matching requests"
                            : "No adjustment requests yet"}
                      </p>

                      <p className="mt-2 text-[13px] text-[var(--secondary)]">
                        {storageError
                          ? "Resolve the message above to load saved data."
                          : allRequests.length
                            ? "Try another search, location, status or date range."
                            : "Requests submitted by Store Managers will appear here."}
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-[12px] text-[var(--secondary)]">
            {rows.length
              ? `Showing ${(currentPage - 1) * 50 + 1}–${Math.min(currentPage * 50, rows.length)} of ${rows.length} matching requests.`
              : "Showing 0 requests."}
          </p>
          <div className="mt-4 flex items-center justify-end gap-3 text-[13px] text-[var(--secondary)]">
            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setPage(currentPage - 1)}
              className="rounded-lg border border-[var(--border)] bg-[#EAF2FE] px-4 py-2 disabled:opacity-40"
            >
              Previous
            </button>
            <span>
              Page {currentPage} of {pages}
            </span>
            <button
              type="button"
              disabled={currentPage === pages}
              onClick={() => setPage(currentPage + 1)}
              className="rounded-lg border border-[var(--border)] bg-[#EAF2FE] px-4 py-2 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </section>
      </div>

      {selected && (
        <ReviewModal
          key={selected.id}
          request={selected}
          locationName={locationName(selected.locationCode)}
          review={getAdjustmentReview(selected)}
          onClose={() => setSelectedId(null)}
          onDecision={decide}
          blocked={
            operationSaving ||
            Boolean(pendingOperation) ||
            Boolean(pendingError) ||
            adjustmentsLoading ||
            Boolean(storageError)
          }
        />
      )}
    </AdminLayout>
  );
}
