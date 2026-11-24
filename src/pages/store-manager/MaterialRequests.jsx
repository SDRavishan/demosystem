import { useEffect, useMemo, useRef, useState } from "react";

import StoreManagerLayout from "../../layouts/StoreManagerLayout";

import { useUsers } from "../../context/UserContext";
import { useInventory } from "../../context/InventoryContext";
import { useMaterialRequests } from "../../context/MaterialRequestContext";

const STATUSES = [
  { value: "ALL", label: "All Statuses" },
  { value: "PENDING", label: "Pending" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
];

const EMPTY_FILTERS = {
  search: "",
  status: "ALL",
  fromDate: "",
  toDate: "",
};

const statusStyles = {
  PENDING: "bg-amber-50 text-amber-700",
  APPROVED: "bg-green-50 text-green-700",
  REJECTED: "bg-red-50 text-red-600",
};

const labelClass = "mb-2 block text-[13px] font-medium text-[var(--dark)]";

const inputClass =
  "h-[46px] w-full rounded-lg border border-[var(--border)] " +
  "bg-white px-3 text-[13px] text-[var(--dark)] outline-none " +
  "transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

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

function localDateString(value = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

function formatDate(value) {
  return value ? value.split("-").reverse().join("/") : "-";
}

function getStatusLabel(status) {
  return STATUSES.find((item) => item.value === status)?.label || status;
}

function isValidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);

  const date = new Date(0);

  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);

  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

function validateFilters(filters) {
  if (filters.fromDate && !isValidDate(filters.fromDate)) {
    return "Please select a valid From date.";
  }

  if (filters.toDate && !isValidDate(filters.toDate)) {
    return "Please select a valid To date.";
  }

  if (filters.fromDate && filters.toDate && filters.fromDate > filters.toDate) {
    return "Submitted From cannot be later than Submitted To.";
  }

  return "";
}

function StatusBadge({ status }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-[12px] font-medium ${
        statusStyles[status] || "bg-gray-100 text-gray-700"
      }`}
    >
      {getStatusLabel(status)}
    </span>
  );
}

function DetailField({ label, children }) {
  return (
    <div className="rounded-lg border border-[var(--border)] px-4 py-3">
      <p className="text-[12px] text-[var(--secondary)]">{label}</p>

      <p className="mt-1 break-words text-[14px] font-medium text-[var(--dark)]">
        {children}
      </p>
    </div>
  );
}

// REQUEST DETAILS POPUP
function RequestDetailsModal({
  request,
  location,
  onClose,
  onDecision,
  reviewBlocked,
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const dialogRef = useRef(null);
  const submitting = useRef(false);

  const canReview = request.status === "PENDING";

  useEffect(() => {
    const opener = document.activeElement;
    const oldOverflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";

    dialogRef.current?.querySelector("button")?.focus();

    return () => {
      document.body.style.overflow = oldOverflow;

      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  const closeModal = () => {
    if (!submitting.current) {
      onClose();
    }
  };

  const handleKeys = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeModal();
    }

    if (event.key !== "Tab") {
      return;
    }

    const controls = [
      ...dialogRef.current.querySelectorAll(
        "button:not(:disabled), [tabindex='0']",
      ),
    ].filter((element) => element.getClientRects().length);

    const first = controls[0];
    const last = controls[controls.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  const handleDecision = async (status) => {
    if (submitting.current || !canReview || reviewBlocked) {
      return;
    }

    submitting.current = true;
    setSaving(true);
    setError("");

    try {
      await onDecision(request.id, status);
    } catch (err) {
      setError(err?.message || "Could not update the request.");

      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#082332]/45 p-4 sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          closeModal();
        }
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="request-details-title"
        onKeyDown={handleKeys}
        className="my-auto max-h-[calc(100dvh-32px)] w-full max-w-[760px] overflow-y-auto rounded-xl bg-white p-5 shadow-2xl sm:p-7"
      >
        {/* HEADER */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-xl bg-blue-50">
              <Icon className="text-[28px] text-blue-600">description</Icon>
            </div>

            <div>
              <h2
                id="request-details-title"
                className="text-[21px] font-semibold text-[var(--dark)]"
              >
                Material Request Details
              </h2>

              <p className="mt-1 text-[13px] text-[var(--secondary)]">
                {request.id}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeModal}
            disabled={saving}
            aria-label="Close request details"
            className="rounded-md p-1 text-[var(--secondary)] hover:bg-[#F4F8FC]"
          >
            <Icon className="text-[24px]">close</Icon>
          </button>
        </div>

        <div className="mt-4 flex justify-end">
          <StatusBadge status={request.status} />
        </div>

        {/* DETAILS */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DetailField label="Requested By">
            {request.requestedByName || request.requestedBy}
          </DetailField>

          <DetailField label="Storage Location">
            {location.code} - {location.name}
          </DetailField>

          <DetailField label="Submitted On">
            {formatDate(
              request.submittedDate || localDateString(request.createdAt),
            )}
          </DetailField>

          <DetailField label="Required By">
            {formatDate(request.requiredDate)}
          </DetailField>

          <DetailField label="Material">
            {request.materialCode} - {request.materialName}
          </DetailField>

          <DetailField label="Quantity Requested">
            {request.quantity} {request.unit}
          </DetailField>
        </div>

        {/* REASON */}
        <div className="mt-4 rounded-lg border border-[var(--border)] p-4">
          <p className="text-[12px] text-[var(--secondary)]">
            Reason / Production Details
          </p>

          <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-[#F4F6FA] p-3 text-[13px] leading-6 text-[var(--dark)]">
            {request.reason}
          </p>
        </div>

        {/* REVIEW INFORMATION */}
        {!canReview && request.reviewedAt && (
          <div className="mt-4 rounded-lg bg-[#F4F8FC] p-4">
            <p className="text-[13px] text-[var(--secondary)]">
              {getStatusLabel(request.status)} by{" "}
              <strong className="font-medium text-[var(--dark)]">
                {request.reviewedByName || request.reviewedBy}
              </strong>{" "}
              on {formatDate(localDateString(request.reviewedAt))}.
            </p>
          </div>
        )}

        <div className="mt-4 flex items-start gap-2 text-[12px] text-[var(--secondary)]">
          <Icon className="text-[18px]">info</Icon>

          <p>
            Approval updates the request status only. Record a separate Stock
            Out when materials are physically issued; this approval does not
            deduct stock.
          </p>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-[13px] text-red-700"
          >
            {error}
          </p>
        )}

        {/* BUTTONS */}
        <div className="mt-6 flex flex-col gap-3 border-t border-[var(--border)] pt-5 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={closeModal}
            disabled={saving}
            className="h-[44px] rounded-lg border border-[var(--border)] px-6 text-[13px] font-medium text-[var(--dark)] hover:bg-[#F4F8FC] disabled:opacity-50"
          >
            Close
          </button>

          {canReview && (
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => handleDecision("REJECTED")}
                disabled={saving || reviewBlocked}
                className="flex h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border border-red-500 px-5 text-[13px] font-semibold text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
              >
                <Icon className="text-[20px]">close</Icon>
                Reject
              </button>

              <button
                type="button"
                onClick={() => handleDecision("APPROVED")}
                disabled={saving || reviewBlocked}
                className="flex h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#16A34A] px-5 text-[13px] font-semibold text-white transition hover:bg-[#15803D] disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
              >
                <Icon className="text-[20px]">check</Icon>

                {saving ? "Saving..." : "Approve"}
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

// MAIN SCREEN
export default function MaterialRequests() {
  const { loggedUser } = useUsers();
  const { locations, locationsLoading, locationsError, refreshLocations } =
    useInventory();

  const {
    requests,
    updateRequestStatus,
    loadError,
    requestsLoading,
    refreshRequests,
    operationSaving,
    pendingOperation,
    pendingError,
    retryPendingOperation,
  } = useMaterialRequests();

  const [filters, setFilters] = useState({
    ...EMPTY_FILTERS,
  });

  const [appliedFilters, setAppliedFilters] = useState({
    ...EMPTY_FILTERS,
  });

  const [filterError, setFilterError] = useState("");

  const [selectedRequestId, setSelectedRequestId] = useState(null);

  const [success, setSuccess] = useState("");
  const [page, setPage] = useState(1);
  const [retryError, setRetryError] = useState("");

  const isStoreManager = loggedUser?.role === "STORE_MANAGER";

  const assignedLocation = loggedUser?.assignedLocation;

  const location = (locations ?? []).find(
    (item) => item.code === assignedLocation,
  );

  // Only requests addressed to this store location.*
  const locationRequests = useMemo(() => {
    if (!isStoreManager || !loggedUser?.id || !assignedLocation) {
      return [];
    }

    return requests
      .filter((request) => request.locationCode === assignedLocation)
      .sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) || b.sequence - a.sequence,
      );
  }, [requests, isStoreManager, loggedUser?.id, assignedLocation]);

  // Counts represent all requests for this location.*
  const counts = useMemo(() => {
    return {
      pending: locationRequests.filter(
        (request) => request.status === "PENDING",
      ).length,

      approved: locationRequests.filter(
        (request) => request.status === "APPROVED",
      ).length,

      rejected: locationRequests.filter(
        (request) => request.status === "REJECTED",
      ).length,
    };
  }, [locationRequests]);

  const filteredRequests = useMemo(() => {
    const query = appliedFilters.search.trim().toLowerCase();

    return locationRequests.filter((request) => {
      const submittedDate =
        request.submittedDate || localDateString(request.createdAt);

      const matchesSearch =
        !query ||
        String(request.materialCode).toLowerCase().includes(query) ||
        String(request.materialName).toLowerCase().includes(query);

      const matchesStatus =
        appliedFilters.status === "ALL" ||
        request.status === appliedFilters.status;

      const matchesFromDate =
        !appliedFilters.fromDate || submittedDate >= appliedFilters.fromDate;

      const matchesToDate =
        !appliedFilters.toDate || submittedDate <= appliedFilters.toDate;

      return matchesSearch && matchesStatus && matchesFromDate && matchesToDate;
    });
  }, [locationRequests, appliedFilters]);

  // Resolve selected request only from allowed records.*
  const selectedRequest = locationRequests.find(
    (request) => request.id === selectedRequestId,
  );

  const handleFilterChange = (event) => {
    const { name, value } = event.target;

    setFilters((previous) => ({
      ...previous,
      [name]: value,
    }));

    setFilterError("");
  };

  const handleSearch = (event) => {
    event.preventDefault();

    const error = validateFilters(filters);

    setFilterError(error);

    if (error) {
      return;
    }

    setAppliedFilters({ ...filters });
    setPage(1);
  };

  const clearFilters = () => {
    setFilters({ ...EMPTY_FILTERS });
    setAppliedFilters({ ...EMPTY_FILTERS });
    setPage(1);
    setFilterError("");
  };

  const handleDecision = async (requestId, status) => {
    try {
      const updated = await updateRequestStatus(requestId, status);
      setSelectedRequestId(null);
      setSuccess(
        `${updated.id} ${getStatusLabel(updated.status).toLowerCase()} successfully. Stock quantity has not changed.`,
      );
    } catch (error) {
      if (error.requestPending) {
        setSelectedRequestId(null);
        return;
      }
      throw error;
    }
  };

  const pages = Math.max(1, Math.ceil(filteredRequests.length / 50));
  const currentPage = Math.min(page, pages);
  const pageRows = filteredRequests.slice(
    (currentPage - 1) * 50,
    currentPage * 50,
  );
  const handleRetryPending = async () => {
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
  if (
    loggedUser?.role === "STORE_MANAGER" &&
    !location &&
    (locationsLoading || locationsError)
  )
    return (
      <StoreManagerLayout>
        <div className="rounded-xl bg-white p-6">
          <p role="status">
            {locationsLoading
              ? "Loading your assigned location…"
              : locationsError}
          </p>
          <button
            type="button"
            onClick={refreshLocations}
            className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-white"
          >
            Retry location
          </button>
        </div>
      </StoreManagerLayout>
    );

  if (!isStoreManager || !location) {
    return (
      <StoreManagerLayout>
        <div className="rounded-xl border border-[var(--border)] bg-white p-6 shadow-sm">
          <h1 className="text-[22px] font-semibold text-[var(--dark)]">
            {!isStoreManager
              ? "Access Denied"
              : "Storage Location Not Assigned"}
          </h1>

          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            {!isStoreManager
              ? "Sign in as a Store Manager to review material requests."
              : "Please contact the administrator to assign a valid storage location."}
          </p>
        </div>
      </StoreManagerLayout>
    );
  }

  const summaryCards = [
    {
      title: "Pending Requests",
      value: counts.pending,
      icon: "schedule",
      iconColor: "text-amber-500",
      iconBg: "bg-amber-50",
    },
    {
      title: "Approved Requests",
      value: counts.approved,
      icon: "check_circle",
      iconColor: "text-green-600",
      iconBg: "bg-green-50",
    },
    {
      title: "Rejected Requests",
      value: counts.rejected,
      icon: "cancel",
      iconColor: "text-red-500",
      iconBg: "bg-red-50",
    },
  ];

  return (
    <StoreManagerLayout>
      <div className="w-full pb-8">
        {/* HEADER */}
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <h1 className="text-[30px] font-semibold text-[var(--dark)]">
              Material Requests
            </h1>

            <p className="mt-1 text-[14px] text-[var(--secondary)]">
              Review production material requests for your assigned location.
            </p>
          </div>

          <div className="flex items-center gap-3 self-start rounded-xl border border-[#E5EDFA] bg-[#EAF2FE] px-4 py-3">
            <Icon className="text-[25px] text-[#315B91]">location_on</Icon>

            <div className="border-l border-[#C4D6F1] pl-3">
              <p className="text-[11px] text-[var(--secondary)]">
                Your Storage Location
              </p>

              <p className="text-[13px] font-semibold text-[var(--dark)]">
                {location.code} - {location.name}
              </p>
            </div>
          </div>
        </div>

        {/* SUMMARY CARDS */}
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          {summaryCards.map((card) => (
            <div
              key={card.title}
              className="flex items-center gap-4 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm"
            >
              <div
                className={`flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-xl ${card.iconBg}`}
              >
                <Icon className={`text-[32px] ${card.iconColor}`}>
                  {card.icon}
                </Icon>
              </div>

              <div>
                <p className="text-[13px] text-[var(--secondary)]">
                  {card.title}
                </p>

                <p className="mt-1 text-[30px] font-semibold text-[var(--dark)]">
                  {loadError || requestsLoading ? "—" : card.value}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* SUCCESS */}
        {success && (
          <div
            role="status"
            className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-[13px] text-green-700"
          >
            <span className="flex items-center gap-2">
              <Icon className="text-[20px]">check_circle</Icon>

              {success}
            </span>

            <button
              type="button"
              onClick={() => setSuccess("")}
              aria-label="Dismiss success message"
              className="rounded p-1 hover:bg-green-100"
            >
              <Icon className="text-[18px]">close</Icon>
            </button>
          </div>
        )}

        {requestsLoading && (
          <p role="status" className="mt-4 text-[13px] text-[var(--secondary)]">
            Refreshing material requests…
          </p>
        )}
        {loadError && (
          <div
            role="alert"
            className="mt-5 rounded-lg bg-red-50 p-4 text-[13px] text-red-700"
          >
            <p>{loadError} Previously loaded requests may be out of date.</p>
            <button
              type="button"
              onClick={refreshRequests}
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
              Saved request operation needs confirmation
            </p>
            <p className="mt-2">
              {pendingError ||
                "An earlier operation has not been confirmed. Resolve it before entering another one."}
            </p>
            {pendingOperation && (
              <>
                <p className="mt-2">
                  {pendingOperation.kind === "SUBMIT"
                    ? `New request · ${pendingOperation.body.materialCode} · ${pendingOperation.body.quantity}`
                    : `${pendingOperation.targetId} · ${pendingOperation.body.status}`}
                </p>
                <button
                  type="button"
                  disabled={operationSaving}
                  onClick={handleRetryPending}
                  className="mt-3 rounded-lg bg-blue-600 px-4 py-2 font-medium text-white disabled:opacity-50"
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
          onSubmit={handleSearch}
          className="mt-6 rounded-xl border border-[var(--border)] bg-white p-4 shadow-sm sm:p-5"
        >
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 2xl:grid-cols-[minmax(220px,1.7fr)_minmax(140px,1fr)_minmax(150px,1fr)_minmax(150px,1fr)_auto]">
            <div>
              <label htmlFor="store-request-search" className={labelClass}>
                Material Code / Name
              </label>

              <div className="relative">
                <Icon className="pointer-events-none absolute left-3 top-3 text-[21px] text-[var(--secondary)]">
                  search
                </Icon>

                <input
                  id="store-request-search"
                  name="search"
                  type="search"
                  value={filters.search}
                  onChange={handleFilterChange}
                  placeholder="Search material code or name..."
                  className={`${inputClass} pl-10`}
                />
              </div>
            </div>

            <div>
              <label htmlFor="store-request-status" className={labelClass}>
                Status
              </label>

              <select
                id="store-request-status"
                name="status"
                value={filters.status}
                onChange={handleFilterChange}
                className={inputClass}
              >
                {STATUSES.map((status) => (
                  <option key={status.value} value={status.value}>
                    {status.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="store-request-from" className={labelClass}>
                Submitted From
              </label>

              <input
                id="store-request-from"
                name="fromDate"
                type="date"
                value={filters.fromDate}
                onChange={handleFilterChange}
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="store-request-to" className={labelClass}>
                Submitted To
              </label>

              <input
                id="store-request-to"
                name="toDate"
                type="date"
                value={filters.toDate}
                onChange={handleFilterChange}
                className={inputClass}
              />
            </div>

            <div className="flex h-[46px] items-center gap-3 sm:col-span-2 2xl:col-span-1">
              <button
                type="submit"
                className="h-[46px] rounded-lg bg-[#2563EB] px-6 text-[13px] font-semibold text-white transition hover:bg-[#1D4ED8]"
              >
                Search
              </button>

              <button
                type="button"
                onClick={clearFilters}
                className="h-[46px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[#EAF2FE] px-4 text-[13px] font-medium text-[#315B91] transition hover:bg-[#DCE9FC]"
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
        <section className="mt-6 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              Incoming Material Requests
            </h2>

            <span
              aria-live="polite"
              className="rounded-full bg-[#EAF2FE] px-3 py-1 text-[12px] font-medium text-[var(--dark)]"
            >
              {filteredRequests.length}{" "}
              {filteredRequests.length === 1 ? "Request" : "Requests"}
            </span>
          </div>

          <div className="mt-5 max-h-[540px] overflow-auto">
            <table className="w-full min-w-[1100px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Request ID",
                    "Submitted",
                    "Requested By",
                    "Material",
                    "Quantity",
                    "Required By",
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
                    <td className="whitespace-nowrap px-4 py-4 text-[12px] font-medium text-[var(--dark)]">
                      {request.id}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {formatDate(
                        request.submittedDate ||
                          localDateString(request.createdAt),
                      )}
                    </td>

                    <td className="px-4 py-4 text-[12px] text-[var(--dark)]">
                      {request.requestedByName || request.requestedBy}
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
                      {request.quantity} {request.unit}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {formatDate(request.requiredDate)}
                    </td>

                    <td className="px-4 py-4">
                      <StatusBadge status={request.status} />
                    </td>

                    <td className="px-4 py-4">
                      <button
                        type="button"
                        disabled={requestsLoading || Boolean(loadError)}
                        onClick={() => {
                          setSuccess("");
                          setSelectedRequestId(request.id);
                        }}
                        aria-label={`View request ${request.id}`}
                        className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-[12px] font-medium text-blue-600 transition hover:bg-blue-50"
                      >
                        <Icon className="text-[18px]">visibility</Icon>
                        View
                      </button>
                    </td>
                  </tr>
                ))}

                {!filteredRequests.length && (
                  <tr>
                    <td colSpan={8} className="px-4 py-14 text-center">
                      <Icon className="text-[40px] text-[#A8B7CC]">
                        assignment
                      </Icon>

                      <p className="mt-3 text-[15px] font-medium text-[var(--dark)]">
                        {requestsLoading
                          ? "Loading requests…"
                          : loadError
                            ? "Requests unavailable"
                            : locationRequests.length
                              ? "No matching requests"
                              : "No material requests yet"}
                      </p>

                      <p className="mt-2 text-[13px] text-[var(--secondary)]">
                        {loadError
                          ? "Resolve the message above to view saved requests."
                          : locationRequests.length
                            ? "Try another search, status or submitted date range."
                            : "Requests submitted for your location will appear here."}
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-[12px] text-[var(--secondary)]">
            {filteredRequests.length
              ? `Showing ${(currentPage - 1) * 50 + 1}–${Math.min(currentPage * 50, filteredRequests.length)} of ${filteredRequests.length} matching requests.`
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

      {/* VIEW POPUP */}
      {selectedRequest && (
        <RequestDetailsModal
          key={`${loggedUser.id}-${selectedRequest.id}`}
          request={selectedRequest}
          location={location}
          onClose={() => setSelectedRequestId(null)}
          onDecision={handleDecision}
          reviewBlocked={
            operationSaving ||
            requestsLoading ||
            Boolean(loadError) ||
            Boolean(pendingOperation) ||
            Boolean(pendingError)
          }
        />
      )}
    </StoreManagerLayout>
  );
}
