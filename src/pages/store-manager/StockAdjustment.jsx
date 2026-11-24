import { useEffect, useMemo, useRef, useState } from "react";

import StoreManagerLayout from "../../layouts/StoreManagerLayout";

import { useUsers } from "../../context/UserContext";
import { useInventory } from "../../context/InventoryContext";
import { useWarehouseStock } from "../../context/WarehouseStockContext";
import { useStockAdjustments } from "../../context/StockAdjustmentContext";

const EMPTY_FILTERS = {
  search: "",
  status: "ALL",
  fromDate: "",
  toDate: "",
};

const STATUSES = ["ALL", "PENDING", "APPROVED", "REJECTED"];

const LABELS = {
  ALL: "All Statuses",
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

const STATUS_STYLES = {
  PENDING: "bg-amber-50 text-amber-700",
  APPROVED: "bg-green-50 text-green-700",
  REJECTED: "bg-red-50 text-red-600",
};

const labelClass = "mb-2 block text-[13px] font-medium text-[var(--dark)]";

const inputClass =
  "h-[46px] w-full rounded-lg border border-[var(--border)] " +
  "bg-white px-3 text-[13px] text-[var(--dark)] outline-none " +
  "focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const readonlyClass = `${inputClass} !bg-[#F3F6FA] !text-[var(--secondary)]`;

const formatNumber = (value) =>
  new Intl.NumberFormat("en-GB", {
    maximumFractionDigits: 3,
  }).format(Number(value));

const formatDate = (value) =>
  value ? value.split("-").reverse().join("/") : "-";

const signed = (value) =>
  `${Number(value) > 0 ? "+" : ""}${formatNumber(value)}`;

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

function StatusBadge({ status }) {
  return (
    <span
      className={`inline-flex rounded-full px-3 py-1 text-[12px] font-medium ${
        STATUS_STYLES[status] || "bg-gray-100 text-gray-700"
      }`}
    >
      {LABELS[status] || status}
    </span>
  );
}

// Shared popup layout
function Modal({ title, subtitle, onClose, children }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";

    const focusTarget =
      dialogRef.current.querySelector("select") ||
      dialogRef.current.querySelector("button");

    focusTarget?.focus();

    return () => {
      document.body.style.overflow = overflow;

      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  function handleKeys(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const items = [
      ...dialogRef.current.querySelectorAll(
        "button:not(:disabled), " +
          "input:not(:disabled), " +
          "select:not(:disabled), " +
          "textarea:not(:disabled)",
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
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#082332]/45 p-4 sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="adjustment-modal-title"
        aria-describedby="adjustment-modal-description"
        onKeyDown={handleKeys}
        className="my-auto max-h-[calc(100dvh-32px)] w-full max-w-[760px] overflow-y-auto rounded-xl bg-white p-5 shadow-2xl sm:p-7"
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-xl bg-[#FDE7EA]">
              <Icon className="text-[27px] text-[var(--primary)]">tune</Icon>
            </div>

            <div>
              <h2
                id="adjustment-modal-title"
                className="text-[21px] font-semibold text-[var(--dark)]"
              >
                {title}
              </h2>

              <p
                id="adjustment-modal-description"
                className="mt-1 text-[13px] text-[var(--secondary)]"
              >
                {subtitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close popup"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--secondary)] hover:bg-[#F4F8FC]"
          >
            <Icon className="text-[24px]">close</Icon>
          </button>
        </div>

        {children}
      </section>
    </div>
  );
}

// New adjustment popup
function NewAdjustment({
  location,
  materials,
  getSnapshot,
  onSubmit,
  onClose,
  blocked,
}) {
  const [materialCode, setMaterialCode] = useState("");
  const [snapshot, setSnapshot] = useState(null);
  const [physicalQuantity, setPhysicalQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const submitting = useRef(false);
  const snapshotSerial = useRef(0);
  const snapshotAbort = useRef(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  useEffect(
    () => () => {
      snapshotAbort.current?.abort();
    },
    [],
  );

  const quantity = Number(physicalQuantity);

  const validQuantity =
    physicalQuantity.trim() !== "" &&
    Number.isFinite(quantity) &&
    quantity >= 0 &&
    quantity <= 999999999.999 &&
    /^(0|[1-9]\d*)(\.\d{1,3})?$/.test(String(quantity));

  const difference =
    snapshot && validQuantity
      ? (Math.round(quantity * 1000) - Math.round(snapshot.quantity * 1000)) /
        1000
      : null;

  function close() {
    if (!submitting.current) {
      onClose();
    }
  }

  async function loadSnapshot(code) {
    const serial = ++snapshotSerial.current;
    snapshotAbort.current?.abort();
    const controller = new AbortController();
    snapshotAbort.current = controller;
    setMaterialCode(code);
    setPhysicalQuantity("");
    setErrors({});
    setSnapshot(null);
    if (!code) {
      setSnapshotLoading(false);
      return;
    }
    setSnapshotLoading(true);
    try {
      const current = await getSnapshot(code, { signal: controller.signal });
      if (!controller.signal.aborted && serial === snapshotSerial.current)
        setSnapshot(current);
    } catch (error) {
      if (error.name !== "AbortError" && serial === snapshotSerial.current)
        setErrors({ material: error.message });
    } finally {
      if (!controller.signal.aborted && serial === snapshotSerial.current)
        setSnapshotLoading(false);
    }
  }
  function chooseMaterial(event) {
    loadSnapshot(event.target.value);
  }

  async function submit(event) {
    event.preventDefault();

    if (submitting.current || blocked || snapshotLoading) {
      return;
    }

    const next = {};

    if (!snapshot) {
      next.material = "Please select a valid material.";
    }

    if (!validQuantity) {
      next.quantity =
        "Enter zero or a positive quantity with at most three decimal places.";
    } else if (difference === 0) {
      next.quantity = "The quantities match. No adjustment is needed.";
    }

    if (!reason.trim()) {
      next.reason = "Please enter a reason for this adjustment.";
    } else if (reason.trim().length > 500) {
      next.reason = "Reason cannot exceed 500 characters.";
    }

    setErrors(next);

    if (Object.keys(next).length) {
      return;
    }

    submitting.current = true;
    setSaving(true);

    try {
      await onSubmit({
        materialCode,
        physicalQuantity,
        reason,
        systemQuantity: snapshot.quantity,
        stockVersion: snapshot.version,
      });
    } catch (error) {
      setErrors({
        general: error.message || "Could not save the request.",
      });

      submitting.current = false;
      setSaving(false);
    }
  }

  const errorFor = (field) =>
    errors[field] && (
      <p role="alert" className="mt-2 text-[12px] text-red-600">
        {errors[field]}
      </p>
    );

  return (
    <Modal
      title="New Stock Adjustment"
      subtitle="Report a difference between system and physical stock."
      onClose={close}
    >
      <form onSubmit={submit} noValidate>
        <fieldset
          disabled={saving || blocked}
          className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2"
        >
          {/* Material */}
          <div>
            <label htmlFor="adjustment-material" className={labelClass}>
              Material <span className="text-red-600">*</span>
            </label>

            <select
              id="adjustment-material"
              value={materialCode}
              onChange={chooseMaterial}
              className={inputClass}
              required
              aria-invalid={Boolean(errors.material)}
            >
              <option value="">Select Material</option>

              {materials.map((material) => (
                <option key={material.code} value={material.code}>
                  {material.code} - {material.name}
                </option>
              ))}
            </select>

            {snapshotLoading && (
              <p role="status" className="mt-2 text-[12px] text-blue-700">
                Loading current system quantity…
              </p>
            )}
            {materialCode && (
              <button
                type="button"
                disabled={saving || blocked || snapshotLoading}
                onClick={() => loadSnapshot(materialCode)}
                className="mt-2 rounded-md bg-[#EAF2FE] px-3 py-2 text-[12px] text-blue-700 disabled:opacity-40"
              >
                Reload system quantity
              </button>
            )}
            {errorFor("material")}

            {!materials.length && (
              <p className="mt-2 text-[12px] text-amber-700">
                No active material stock records exist at your location.
              </p>
            )}
          </div>

          {/* Location */}
          <div>
            <label htmlFor="adjustment-location" className={labelClass}>
              Storage Location
            </label>

            <input
              id="adjustment-location"
              className={readonlyClass}
              value={`${location.code} - ${location.name}`}
              readOnly
            />

            <p className="mt-2 text-[11px] text-[var(--secondary)]">
              Assigned to your account.
            </p>
          </div>

          {/* Quantities */}
          <div className="grid grid-cols-1 gap-4 sm:col-span-2 sm:grid-cols-[1fr_1fr_100px]">
            <div>
              <label htmlFor="adjustment-system" className={labelClass}>
                System Quantity
              </label>

              <input
                id="adjustment-system"
                className={readonlyClass}
                readOnly
                value={snapshot ? formatNumber(snapshot.quantity) : "-"}
              />
            </div>

            <div>
              <label htmlFor="adjustment-physical" className={labelClass}>
                Physical Quantity <span className="text-red-600">*</span>
              </label>

              <input
                id="adjustment-physical"
                className={inputClass}
                type="number"
                min="0"
                step="0.001"
                max="999999999.999"
                placeholder="Enter actual quantity"
                value={physicalQuantity}
                onChange={(event) => {
                  setPhysicalQuantity(event.target.value);

                  setErrors((old) => ({
                    ...old,
                    quantity: "",
                    general: "",
                  }));
                }}
                required
                aria-invalid={Boolean(errors.quantity)}
              />

              {errorFor("quantity")}
            </div>

            <div>
              <label htmlFor="adjustment-unit" className={labelClass}>
                Unit
              </label>

              <input
                id="adjustment-unit"
                className={readonlyClass}
                value={snapshot?.unit || "-"}
                readOnly
              />
            </div>
          </div>

          {/* Difference preview */}
          {difference !== null && (
            <div
              className={`rounded-lg border p-4 sm:col-span-2 ${
                difference < 0
                  ? "border-red-200 bg-red-50"
                  : difference > 0
                    ? "border-green-200 bg-green-50"
                    : "border-[var(--border)] bg-[#F4F8FC]"
              }`}
            >
              <p className="text-[13px] font-medium text-[var(--dark)]">
                Adjustment Difference
              </p>

              <div className="mt-2 flex flex-wrap items-center gap-3">
                <strong
                  className={`text-[30px] ${
                    difference < 0
                      ? "text-red-600"
                      : difference > 0
                        ? "text-green-600"
                        : "text-[var(--secondary)]"
                  }`}
                >
                  {signed(difference)} {snapshot.unit}
                </strong>

                <span className="rounded-full bg-white/80 px-3 py-1 text-[12px] font-medium text-[var(--dark)]">
                  {difference < 0
                    ? "Decrease"
                    : difference > 0
                      ? "Increase"
                      : "No Change"}
                </span>
              </div>

              <p className="mt-1 text-[12px] leading-6 text-[var(--secondary)]">
                {difference === 0
                  ? "System and physical quantities match. No request is needed."
                  : `Stock will ${
                      difference > 0 ? "increase" : "decrease"
                    } from ${formatNumber(snapshot.quantity)} ${
                      snapshot.unit
                    } to ${formatNumber(quantity)} ${
                      snapshot.unit
                    } after approval.`}
              </p>
            </div>
          )}

          {/* Reason */}
          <div className="sm:col-span-2">
            <label htmlFor="adjustment-reason" className={labelClass}>
              Reason <span className="text-red-600">*</span>
            </label>

            <div className="relative">
              <textarea
                id="adjustment-reason"
                rows={4}
                maxLength={500}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);

                  setErrors((old) => ({
                    ...old,
                    reason: "",
                    general: "",
                  }));
                }}
                placeholder="Explain the difference found during your physical stock count..."
                required
                aria-invalid={Boolean(errors.reason)}
                className="min-h-[110px] w-full resize-y rounded-lg border border-[var(--border)] p-3 pb-8 text-[13px] text-[var(--dark)] outline-none focus:border-blue-500"
              />

              <span className="pointer-events-none absolute bottom-3 right-3 text-[11px] text-[var(--secondary)]">
                {reason.length}/500
              </span>
            </div>

            {errorFor("reason")}
          </div>
        </fieldset>

        <div className="mt-4 flex items-start gap-2 rounded-lg bg-blue-50 px-4 py-3 text-[12px] text-blue-700">
          <Icon className="text-[18px]">info</Icon>

          <p>Stock will change only after administrator approval.</p>
        </div>

        {errors.general && (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"
          >
            {errors.general}
          </p>
        )}

        <div className="mt-6 flex flex-col-reverse justify-end gap-3 border-t border-[var(--border)] pt-5 sm:flex-row">
          <button
            type="button"
            onClick={close}
            disabled={saving}
            className="h-[44px] rounded-lg border border-[var(--border)] px-6 text-[13px] font-medium text-blue-600 hover:bg-blue-50"
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={
              saving ||
              blocked ||
              snapshotLoading ||
              !snapshot ||
              !materials.length
            }
            className="flex h-[44px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-[13px] font-semibold text-white hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Icon className="text-[20px]">send</Icon>

            {saving ? "Submitting..." : "Submit Request"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// View request popup
function ViewAdjustment({ request, location, onClose }) {
  const fields = [
    ["Request ID", request.id],
    ["Status", <StatusBadge key="status" status={request.status} />],
    ["Storage Location", `${location.code} - ${location.name}`],
    ["Submitted", formatDate(request.submittedDate)],
    ["Material", `${request.materialCode} - ${request.materialName}`],
    ["Requested By", request.requestedByName || request.requestedBy],
    [
      "System Quantity at Submission",
      `${formatNumber(request.systemQuantity)} ${request.unit}`,
    ],
    [
      "Physical Quantity",
      `${formatNumber(request.physicalQuantity)} ${request.unit}`,
    ],
  ];

  return (
    <Modal
      title="Stock Adjustment Details"
      subtitle={request.id}
      onClose={onClose}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div
            key={label}
            className="rounded-lg border border-[var(--border)] p-3"
          >
            <p className="text-[12px] text-[var(--secondary)]">{label}</p>

            <div className="mt-1 break-words text-[13px] font-medium text-[var(--dark)]">
              {value}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 rounded-lg bg-[#F4F8FC] p-4">
        <p className="text-[12px] text-[var(--secondary)]">
          Adjustment Difference
        </p>

        <p
          className={`mt-1 text-[24px] font-semibold ${
            request.difference < 0 ? "text-red-600" : "text-green-600"
          }`}
        >
          {signed(request.difference)} {request.unit}
        </p>
      </div>

      <div className="mt-4 rounded-lg border border-[var(--border)] p-4">
        <p className="text-[12px] text-[var(--secondary)]">Reason</p>

        <p className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-6 text-[var(--dark)]">
          {request.reason}
        </p>
      </div>

      {request.status === "PENDING" && (
        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-700">
          Awaiting administrator approval. This request has not changed stock.
        </p>
      )}

      {request.status !== "PENDING" && (
        <div className="mt-4 rounded-lg bg-blue-50 p-4 text-[13px] text-[var(--dark)]">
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
        </div>
      )}

      <div className="mt-6 flex justify-end border-t border-[var(--border)] pt-5">
        <button
          type="button"
          onClick={onClose}
          className="h-[44px] rounded-lg border border-[var(--border)] px-6 text-[13px] font-medium text-[var(--dark)] hover:bg-[#F4F8FC]"
        >
          Close
        </button>
      </div>
    </Modal>
  );
}

// Main page
export default function StockAdjustment() {
  const { loggedUser } = useUsers();
  const {
    locations,
    materials,
    locationsLoading,
    locationsError,
    refreshLocations,
    materialsLoading,
    materialsError,
    refreshMaterials,
  } = useInventory();
  const { warehouseStock, stockLoading, stockError, refreshStock } =
    useWarehouseStock();

  const {
    adjustmentRequests,
    getStockSnapshot,
    submitAdjustmentRequest,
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
  const [newOpen, setNewOpen] = useState(false);
  const [viewId, setViewId] = useState(null);
  const [success, setSuccess] = useState("");
  const [page, setPage] = useState(1);
  const [retryError, setRetryError] = useState("");

  const location = (locations ?? []).find(
    (item) => item.code === loggedUser?.assignedLocation,
  );

  const allowed =
    loggedUser?.role === "STORE_MANAGER" && Boolean(loggedUser.id && location);

  // Only active registered materials with a stock record*
  // at the manager's assigned location.*
  const materialOptions = useMemo(() => {
    if (!allowed) {
      return [];
    }

    return (materials ?? [])
      .map((item) => ({
        code: String(item.code ?? item.materialCode ?? ""),
        name: String(item.name ?? item.materialName ?? ""),
        active:
          item.isActive !== false &&
          !["inactive", "disabled"].includes(
            String(item.status ?? "").toLowerCase(),
          ),
      }))
      .filter(
        (item) =>
          item.active &&
          item.code &&
          item.name &&
          warehouseStock.some(
            (stock) =>
              stock.locationCode === loggedUser.assignedLocation &&
              stock.materialCode === item.code,
          ),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allowed, loggedUser, materials, warehouseStock]);

  // This Store Manager's own adjustment requests.*
  const myRequests = useMemo(() => {
    if (!allowed) {
      return [];
    }

    return adjustmentRequests
      .filter(
        (request) =>
          request.requestedBy === loggedUser.id &&
          request.locationCode === loggedUser.assignedLocation,
      )
      .sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) || b.sequence - a.sequence,
      );
  }, [adjustmentRequests, allowed, loggedUser]);

  const rows = useMemo(() => {
    const query = applied.search.trim().toLowerCase();

    return myRequests.filter((request) => {
      const matchesSearch =
        !query ||
        request.materialCode.toLowerCase().includes(query) ||
        request.materialName.toLowerCase().includes(query);

      const matchesStatus =
        applied.status === "ALL" || request.status === applied.status;

      const matchesFrom =
        !applied.fromDate || request.submittedDate >= applied.fromDate;

      const matchesTo =
        !applied.toDate || request.submittedDate <= applied.toDate;

      return matchesSearch && matchesStatus && matchesFrom && matchesTo;
    });
  }, [myRequests, applied]);

  const selected = myRequests.find((request) => request.id === viewId);

  function changeFilter(event) {
    const { name, value } = event.target;

    setFilters((old) => ({
      ...old,
      [name]: value,
    }));

    setFilterError("");
  }

  function resetFilters() {
    setFilters({ ...EMPTY_FILTERS });
    setApplied({ ...EMPTY_FILTERS });
    setPage(1);
    setFilterError("");
  }

  function search(event) {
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
  }

  async function submit(form) {
    let request;
    try {
      request = await submitAdjustmentRequest(form);
    } catch (error) {
      if (error.requestPending) {
        setNewOpen(false);
        return;
      }
      throw error;
    }

    setNewOpen(false);
    resetFilters();

    setSuccess(
      `${request.id} submitted successfully. Status: Pending. Stock has not changed.`,
    );
  }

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
  if (
    loggedUser?.role === "STORE_MANAGER" &&
    !location &&
    (locationsLoading || locationsError)
  )
    return (
      <StoreManagerLayout>
        <div className="rounded-xl bg-white p-6">
          <p>{locationsLoading ? "Loading your location…" : locationsError}</p>
          <button
            type="button"
            onClick={refreshLocations}
            className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-white"
          >
            Retry location
          </button>
        </div>
      </StoreManagerLayout>
    );
  if (!allowed) {
    return (
      <StoreManagerLayout>
        <div className="rounded-xl border border-[var(--border)] bg-white p-6 shadow-sm">
          <h1 className="text-[22px] font-semibold text-[var(--dark)]">
            {loggedUser?.role !== "STORE_MANAGER"
              ? "Access Denied"
              : "Storage Location Not Assigned"}
          </h1>

          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            Sign in as a Store Manager with a valid assigned location to request
            stock adjustments.
          </p>
        </div>
      </StoreManagerLayout>
    );
  }

  return (
    <StoreManagerLayout>
      <div className="w-full pb-8">
        {/* Page header */}
        <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-center">
          <div>
            <h1 className="text-[30px] font-semibold text-[var(--dark)]">
              My Stock Adjustment Requests
            </h1>

            <p className="mt-1 text-[14px] text-[var(--secondary)]">
              Track stock corrections submitted for administrator approval.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3 rounded-xl border border-[#E5EDFA] bg-[#EAF2FE] px-4 py-3">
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

            <button
              type="button"
              disabled={
                Boolean(storageError) ||
                adjustmentsLoading ||
                operationSaving ||
                Boolean(pendingOperation) ||
                Boolean(pendingError) ||
                stockLoading ||
                Boolean(stockError) ||
                materialsLoading ||
                Boolean(materialsError)
              }
              onClick={() => {
                setSuccess("");
                setNewOpen(true);
              }}
              className="flex h-[46px] items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--primary)] px-5 text-[13px] font-semibold text-white hover:bg-[var(--primary-hover)] disabled:opacity-50"
            >
              <Icon className="text-[21px]">add</Icon>
              New Stock Adjustment
            </button>
          </div>
        </div>

        {/* Success */}
        {success && (
          <div
            role="status"
            className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-[13px] text-green-700"
          >
            <span>{success}</span>

            <button
              type="button"
              aria-label="Dismiss success message"
              onClick={() => setSuccess("")}
              className="rounded p-1 hover:bg-green-100"
            >
              <Icon className="text-[18px]">close</Icon>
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

        {(stockError || materialsError) && (
          <div
            role="alert"
            className="mt-4 rounded-lg bg-red-50 p-4 text-sm text-red-700"
          >
            <p>{stockError || materialsError}</p>
            <button
              type="button"
              onClick={() => {
                refreshStock();
                refreshMaterials();
              }}
              className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-white"
            >
              Refresh stock and materials
            </button>
          </div>
        )}
        {/* Filters */}
        <form
          onSubmit={search}
          className="mt-6 rounded-xl border border-[var(--border)] bg-white p-4 shadow-sm sm:p-5"
        >
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 2xl:grid-cols-[minmax(220px,1.7fr)_minmax(140px,1fr)_minmax(150px,1fr)_minmax(150px,1fr)_auto]">
            <div>
              <label htmlFor="adj-search" className={labelClass}>
                Material Code / Name
              </label>

              <div className="relative">
                <Icon className="pointer-events-none absolute left-3 top-3 text-[21px] text-[var(--secondary)]">
                  search
                </Icon>

                <input
                  id="adj-search"
                  type="search"
                  name="search"
                  value={filters.search}
                  onChange={changeFilter}
                  placeholder="Search material code or name..."
                  className={`${inputClass} pl-10`}
                />
              </div>
            </div>

            <div>
              <label htmlFor="adj-status" className={labelClass}>
                Status
              </label>

              <select
                id="adj-status"
                name="status"
                value={filters.status}
                onChange={changeFilter}
                className={inputClass}
              >
                {STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {LABELS[status]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="adj-from" className={labelClass}>
                Submitted From
              </label>

              <input
                id="adj-from"
                type="date"
                name="fromDate"
                value={filters.fromDate}
                onChange={changeFilter}
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="adj-to" className={labelClass}>
                Submitted To
              </label>

              <input
                id="adj-to"
                type="date"
                name="toDate"
                value={filters.toDate}
                onChange={changeFilter}
                className={inputClass}
              />
            </div>

            <div className="flex h-[46px] items-center gap-3 sm:col-span-2 2xl:col-span-1">
              <button
                type="submit"
                className="h-[46px] rounded-lg bg-[#2563EB] px-6 text-[13px] font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Search
              </button>

              <button
                type="button"
                onClick={resetFilters}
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

        {/* Request table */}
        <section className="mt-5 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              My Adjustment Requests
            </h2>

            <span
              aria-live="polite"
              className="rounded-full bg-[#EAF2FE] px-3 py-1 text-[12px] font-medium text-[var(--dark)]"
            >
              {rows.length} {rows.length === 1 ? "Request" : "Requests"}
            </span>
          </div>

          <div className="mt-5 max-h-[540px] overflow-auto">
            <table className="w-full min-w-[1050px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Request ID",
                    "Submitted",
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
                    <td className="whitespace-nowrap px-4 py-4 text-[12px] font-medium text-[var(--dark)]">
                      {request.id}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {formatDate(request.submittedDate)}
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
                      {formatNumber(request.systemQuantity)} {request.unit}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {formatNumber(request.physicalQuantity)} {request.unit}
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
                      <StatusBadge status={request.status} />
                    </td>

                    <td className="px-4 py-4">
                      <button
                        type="button"
                        aria-label={`View ${request.id}`}
                        onClick={() => setViewId(request.id)}
                        className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-[12px] font-medium text-blue-600 hover:bg-blue-50"
                      >
                        <Icon className="text-[18px]">visibility</Icon>
                        View
                      </button>
                    </td>
                  </tr>
                ))}

                {!rows.length && (
                  <tr>
                    <td colSpan={8} className="px-4 py-14 text-center">
                      <Icon className="text-[40px] text-[#A8B7CC]">
                        inventory
                      </Icon>

                      <p className="mt-3 text-[15px] font-medium text-[var(--dark)]">
                        {storageError
                          ? "Requests unavailable"
                          : myRequests.length
                            ? "No matching requests"
                            : "No stock adjustment requests yet"}
                      </p>

                      <p className="mt-2 text-[13px] text-[var(--secondary)]">
                        {storageError
                          ? "Resolve the message above to view saved requests."
                          : myRequests.length
                            ? "Try another search, status or submitted date range."
                            : "Click New Stock Adjustment to submit your first request."}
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

      {/* New request popup */}
      {newOpen && (
        <NewAdjustment
          key={`${loggedUser.id}-${location.code}`}
          location={location}
          materials={materialOptions}
          getSnapshot={getStockSnapshot}
          onSubmit={submit}
          blocked={
            operationSaving ||
            Boolean(pendingOperation) ||
            Boolean(pendingError)
          }
          onClose={() => setNewOpen(false)}
        />
      )}

      {/* View popup */}
      {selected && (
        <ViewAdjustment
          key={selected.id}
          request={selected}
          location={location}
          onClose={() => setViewId(null)}
        />
      )}
    </StoreManagerLayout>
  );
}
