import { useEffect, useMemo, useRef, useState } from "react";

import StoreManagerLayout from "../../layouts/StoreManagerLayout";

import { useUsers } from "../../context/UserContext";
import { useInventory } from "../../context/InventoryContext";
import { useWarehouseStock } from "../../context/WarehouseStockContext";
import { useStockTransfers } from "../../context/StockTransferContext";

const EMPTY = {
  search: "",
  status: "ALL",
  fromDate: "",
  toDate: "",
};

const LABELS = {
  IN_TRANSIT: "In Transit",
  RECEIVED: "Received",
  ISSUE_REPORTED: "Issue Reported",
};

const COLORS = {
  IN_TRANSIT: "bg-amber-50 text-amber-700",
  RECEIVED: "bg-green-50 text-green-700",
  ISSUE_REPORTED: "bg-red-50 text-red-600",
};

const inputClass =
  "h-[46px] w-full rounded-lg border border-[var(--border)] " +
  "bg-white px-3 text-[13px] text-[var(--dark)] outline-none " +
  "focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const readonlyClass = `${inputClass} !bg-[#F3F6FA] !text-[var(--secondary)]`;

const labelClass = "mb-2 block text-[13px] font-medium text-[var(--dark)]";

const number = (value) =>
  new Intl.NumberFormat("en-GB", {
    maximumFractionDigits: 3,
  }).format(Number(value));

const date = (value) => (value ? value.split("-").reverse().join("/") : "-");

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
        COLORS[status] || "bg-gray-100 text-gray-700"
      }`}
    >
      {LABELS[status] || status}
    </span>
  );
}

// Shared popup
function Modal({ title, subtitle, onClose, children }) {
  const dialog = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";

    (
      dialog.current.querySelector("select") ||
      dialog.current.querySelector("button")
    )?.focus();

    return () => {
      document.body.style.overflow = overflow;

      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  function keys(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const items = [
      ...dialog.current.querySelectorAll(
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
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="transfer-modal-title"
        aria-describedby="transfer-modal-description"
        onKeyDown={keys}
        className="my-auto max-h-[calc(100dvh-32px)] w-full max-w-[760px] overflow-y-auto rounded-xl bg-white p-5 shadow-2xl sm:p-7"
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-xl bg-[#FDE7EA]">
              <Icon className="text-[27px] text-[var(--primary)]">
                swap_horiz
              </Icon>
            </div>

            <div>
              <h2
                id="transfer-modal-title"
                className="text-[21px] font-semibold text-[var(--dark)]"
              >
                {title}
              </h2>

              <div
                id="transfer-modal-description"
                className="mt-1 text-[13px] text-[var(--secondary)]"
              >
                {subtitle}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close popup"
            className="rounded p-1 text-[var(--secondary)] hover:bg-[#F4F8FC]"
          >
            <Icon className="text-[24px]">close</Icon>
          </button>
        </div>

        {children}
      </section>
    </div>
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

// Send transfer popup
function NewTransfer({
  location,
  destinations,
  materials,
  getSnapshot,
  onSubmit,
  onClose,
  blocked,
}) {
  const [form, setForm] = useState({
    toLocationCode: "",
    materialCode: "",
    quantity: "",
    reason: "",
  });

  const [snapshot, setSnapshot] = useState(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const snapshotRequest = useRef(0),
    snapshotAbort = useRef(null);
  useEffect(
    () => () => {
      ++snapshotRequest.current;
      snapshotAbort.current?.abort();
    },
    [],
  );
  async function loadSnapshot(code) {
    const serial = ++snapshotRequest.current;
    snapshotAbort.current?.abort();
    const controller = new AbortController();
    snapshotAbort.current = controller;
    setSnapshot(null);
    setSnapshotLoading(Boolean(code));
    if (!code) return;
    try {
      const fresh = await getSnapshot(code, { signal: controller.signal });
      if (!controller.signal.aborted && serial === snapshotRequest.current) {
        setSnapshot(fresh);
        setErrors((old) => ({ ...old, materialCode: "", general: "" }));
      }
    } catch (error) {
      if (error.name !== "AbortError" && serial === snapshotRequest.current)
        setErrors((old) => ({ ...old, materialCode: error.message }));
    } finally {
      if (!controller.signal.aborted && serial === snapshotRequest.current)
        setSnapshotLoading(false);
    }
  }
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const submitting = useRef(false);

  const quantity = Number(form.quantity);

  const validQuantity =
    form.quantity.trim() !== "" &&
    Number.isFinite(quantity) &&
    quantity > 0 &&
    quantity <= 999999999.999 &&
    /^(0|[1-9]\d*)(\.\d{1,3})?$/.test(form.quantity.trim());

  const remaining =
    snapshot && validQuantity
      ? (Math.round(snapshot.quantity * 1000) - Math.round(quantity * 1000)) /
        1000
      : null;

  const insufficient = remaining !== null && remaining < 0;

  const lowStock =
    remaining !== null &&
    !insufficient &&
    remaining < snapshot.minimumStockLevel;

  function close() {
    if (!submitting.current) {
      onClose();
    }
  }

  function change(event) {
    const { name, value } = event.target;

    setForm((old) => ({
      ...old,
      [name]: value,
    }));

    setErrors((old) => ({
      ...old,
      [name]: "",
      general: "",
    }));

    if (name === "materialCode") {
      setForm((old) => ({ ...old, quantity: "" }));
      void loadSnapshot(value);
    }
  }

  async function submit(event) {
    event.preventDefault();

    if (submitting.current || blocked || snapshotLoading) {
      return;
    }

    const next = {};

    if (!destinations.some((item) => item.code === form.toLocationCode)) {
      next.toLocationCode = "Select a different valid destination.";
    }

    if (!snapshot) {
      next.materialCode = "Please select a valid material.";
    }

    if (!validQuantity) {
      next.quantity =
        "Enter a positive quantity with at most 3 decimal places (maximum 999,999,999.999).";
    } else if (insufficient) {
      next.quantity = "Transfer quantity exceeds available stock.";
    }

    if (!form.reason.trim()) {
      next.reason = "Please enter a transfer reason.";
    } else if (form.reason.trim().length > 500) {
      next.reason = "Reason cannot exceed 500 characters.";
    }

    setErrors(next);

    if (Object.keys(next).length) {
      return;
    }

    try {
      submitting.current = true;
      setSaving(true);

      await onSubmit({
        ...form,
        availableQuantity: snapshot.quantity,
        stockVersion: snapshot.version,
      });
    } catch (err) {
      if (err.code === "TRANSFER_STOCK_CHANGED") setSnapshot(null);
      setErrors({
        general: err.message || "Could not send the transfer.",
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
      title="New Stock Transfer"
      subtitle="Send material stock to another location."
      onClose={close}
    >
      <form onSubmit={submit} noValidate>
        <fieldset
          disabled={saving || blocked}
          className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2"
        >
          <div>
            <label htmlFor="transfer-from" className={labelClass}>
              From Location
            </label>

            <input
              id="transfer-from"
              readOnly
              className={readonlyClass}
              value={`${location.code} - ${location.name}`}
            />
          </div>

          <div>
            <label htmlFor="transfer-to" className={labelClass}>
              To Location <span className="text-red-600">*</span>
            </label>

            <select
              id="transfer-to"
              name="toLocationCode"
              value={form.toLocationCode}
              onChange={change}
              className={inputClass}
              required
            >
              <option value="">Select Destination</option>

              {destinations.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code} - {item.name}
                </option>
              ))}
            </select>

            {errorFor("toLocationCode")}
          </div>

          <div>
            <label htmlFor="transfer-material" className={labelClass}>
              Material <span className="text-red-600">*</span>
            </label>

            <select
              id="transfer-material"
              name="materialCode"
              value={form.materialCode}
              onChange={change}
              className={inputClass}
              required
            >
              <option value="">Select Material</option>

              {materials.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code} - {item.name}
                </option>
              ))}
            </select>

            {errorFor("materialCode")}

            {!materials.length && (
              <p className="mt-2 text-[12px] text-amber-700">
                No active materials with available stock at your location.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="transfer-available" className={labelClass}>
              Available Quantity
            </label>

            <input
              id="transfer-available"
              readOnly
              className={readonlyClass}
              value={
                snapshotLoading
                  ? "Loading availability…"
                  : snapshot
                    ? `${number(snapshot.quantity)} ${snapshot.unit}`
                    : "-"
              }
            />
            <button
              type="button"
              onClick={() => loadSnapshot(form.materialCode)}
              disabled={
                saving || blocked || snapshotLoading || !form.materialCode
              }
              className="mt-2 rounded-md bg-blue-50 px-3 py-2 text-[12px] text-blue-700 disabled:opacity-50"
            >
              Reload availability
            </button>
          </div>

          <div>
            <label htmlFor="transfer-quantity" className={labelClass}>
              Transfer Quantity <span className="text-red-600">*</span>
            </label>

            <input
              id="transfer-quantity"
              name="quantity"
              type="number"
              min="0"
              step="0.001"
              max="999999999.999"
              value={form.quantity}
              onChange={change}
              placeholder="Enter quantity"
              className={inputClass}
              required
            />

            {errorFor("quantity")}
          </div>

          <div>
            <label htmlFor="transfer-unit" className={labelClass}>
              Unit
            </label>

            <input
              id="transfer-unit"
              readOnly
              className={readonlyClass}
              value={snapshot?.unit || "-"}
            />
          </div>

          {remaining !== null && (
            <div
              className={`rounded-lg p-3 text-[13px] sm:col-span-2 ${
                insufficient
                  ? "bg-red-50 text-red-700"
                  : "bg-blue-50 text-blue-700"
              }`}
            >
              {insufficient
                ? "Insufficient stock for this transfer."
                : `Remaining stock after sending: ${number(
                    remaining,
                  )} ${snapshot.unit}`}
            </div>
          )}

          {lowStock && (
            <p className="rounded-lg bg-amber-50 p-3 text-[12px] text-amber-800 sm:col-span-2">
              Remaining stock will be below the minimum level of{" "}
              {number(snapshot.minimumStockLevel)} {snapshot.unit}. You can
              still send this transfer.
            </p>
          )}

          <div className="sm:col-span-2">
            <label htmlFor="transfer-reason" className={labelClass}>
              Reason <span className="text-red-600">*</span>
            </label>

            <textarea
              id="transfer-reason"
              name="reason"
              rows={3}
              maxLength={500}
              value={form.reason}
              onChange={change}
              placeholder="Explain why the stock is being transferred..."
              required
              className="w-full resize-y rounded-lg border border-[var(--border)] p-3 text-[13px] text-[var(--dark)] outline-none focus:border-blue-500"
            />

            <p className="mt-1 text-right text-[11px] text-[var(--secondary)]">
              {form.reason.length}/500
            </p>

            {errorFor("reason")}
          </div>
        </fieldset>

        <p className="mt-4 flex items-start gap-2 rounded-lg bg-blue-50 p-3 text-[12px] text-blue-700">
          <Icon className="text-[18px]">info</Icon>
          Sending deducts stock from your location. Destination stock updates
          after receipt confirmation.
        </p>

        {errors.general && (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"
          >
            {errors.general}
          </p>
        )}

        <div className="mt-5 flex flex-col-reverse justify-end gap-3 border-t border-[var(--border)] pt-5 sm:flex-row">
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
              !materials.length ||
              !destinations.length
            }
            className="flex h-[44px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-[13px] font-semibold text-white hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Icon className="text-[20px]">send</Icon>

            {saving ? "Sending..." : "Send Transfer"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// View / receive popup
function TransferDetails({
  transfer,
  locationCode,
  onClose,
  onReceive,
  onReport,
  blocked,
}) {
  const [issue, setIssue] = useState("");
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submitting = useRef(false);
  const issueRef = useRef(null);

  const incoming = transfer.toLocationCode === locationCode;

  const awaiting =
    incoming && ["IN_TRANSIT", "ISSUE_REPORTED"].includes(transfer.status);

  function close() {
    if (!submitting.current) {
      onClose();
    }
  }

  async function act(action) {
    if (submitting.current || blocked || !awaiting) {
      return;
    }

    setError("");

    if (action === "ISSUE" && (!issue.trim() || issue.trim().length > 500)) {
      setError("Enter issue details between 1 and 500 characters.");

      issueRef.current?.focus();
      return;
    }

    if (action === "RECEIVE" && !checked) {
      setError("Confirm that the full quantity has arrived and been checked.");
      return;
    }

    submitting.current = true;
    setSaving(true);

    try {
      if (action === "RECEIVE") {
        await onReceive(transfer.id, checked);
      } else {
        await onReport(transfer.id, issue);
      }
    } catch (err) {
      setError(err.message || "Could not update the transfer.");

      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Transfer Details"
      subtitle={
        <span className="flex items-center gap-3">
          {transfer.id}
          <Badge status={transfer.status} />
        </span>
      }
      onClose={close}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Detail label="From Location">
          {transfer.fromLocationCode} - {transfer.fromLocationName}
        </Detail>

        <Detail label="To Location">
          {transfer.toLocationCode} - {transfer.toLocationName}
        </Detail>

        <Detail label="Sent By">
          {transfer.sentByName || transfer.sentBy}
        </Detail>

        <Detail label="Sent On">{date(transfer.sentDate)}</Detail>

        <Detail label="Material">
          {transfer.materialCode} - {transfer.materialName}
        </Detail>

        <Detail label="Quantity Sent">
          {number(transfer.quantity)} {transfer.unit}
        </Detail>
      </div>

      <div className="mt-4">
        <p className={labelClass}>Reason</p>

        <p className="whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] p-3 text-[13px] leading-6 text-[var(--dark)]">
          {transfer.reason}
        </p>
      </div>

      {transfer.issueReason && (
        <div
          className={`mt-4 rounded-lg p-4 text-[13px] ${
            transfer.status === "RECEIVED"
              ? "bg-[#F4F8FC] text-[var(--dark)]"
              : "bg-red-50 text-red-700"
          }`}
        >
          <p className="font-medium">
            {transfer.status === "RECEIVED"
              ? "Previously Reported Issue"
              : "Issue Reported"}
          </p>

          <p className="mt-2 whitespace-pre-wrap break-words">
            {transfer.issueReason}
          </p>

          <p className="mt-2 text-[12px]">
            Reported by{" "}
            {transfer.issueReportedByName || transfer.issueReportedBy}
            {transfer.issueReportedAt
              ? ` on ${new Date(transfer.issueReportedAt).toLocaleString(
                  "en-GB",
                )}`
              : ""}
            .
          </p>

          {transfer.issueResolvedAt && (
            <p className="mt-2 text-[12px]">
              Resolved on receipt:{" "}
              {new Date(transfer.issueResolvedAt).toLocaleString("en-GB")}.
            </p>
          )}
        </div>
      )}

      {transfer.status === "RECEIVED" && (
        <p className="mt-4 rounded-lg bg-green-50 p-4 text-[13px] text-green-700">
          Received by {transfer.receivedByName || transfer.receivedBy}
          {transfer.receivedAt
            ? ` on ${new Date(transfer.receivedAt).toLocaleString("en-GB")}`
            : ""}
          . Destination stock has been updated.
        </p>
      )}

      {!incoming && transfer.status !== "RECEIVED" && (
        <p className="mt-4 rounded-lg bg-blue-50 p-3 text-[12px] text-blue-700">
          Stock has left your location. Awaiting destination confirmation.
          Contact the receiving manager if an issue is reported; stock is not
          automatically returned.
        </p>
      )}

      {blocked && awaiting && (
        <p
          role="status"
          className="mt-4 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-800"
        >
          Refresh the list or resolve the saved operation before receiving or
          reporting an issue.
        </p>
      )}
      {awaiting && (
        <>
          {transfer.status === "IN_TRANSIT" && (
            <div className="mt-4">
              <label htmlFor="transfer-issue" className={labelClass}>
                Issue Details (required when reporting an issue)
              </label>

              <textarea
                ref={issueRef}
                id="transfer-issue"
                rows={3}
                maxLength={500}
                value={issue}
                disabled={saving || blocked}
                onChange={(event) => {
                  setIssue(event.target.value);
                  setError("");
                }}
                placeholder="Describe any missing quantity, damage or other receiving issue..."
                className="w-full resize-y rounded-lg border border-[var(--border)] p-3 text-[13px] text-[var(--dark)] outline-none focus:border-blue-500"
              />

              <p className="mt-1 text-right text-[11px] text-[var(--secondary)]">
                {issue.length}/500
              </p>
            </div>
          )}

          <p className="mt-4 rounded-lg bg-blue-50 p-3 text-[12px] leading-6 text-blue-700">
            Confirm receipt only after all {number(transfer.quantity)}{" "}
            {transfer.unit} has arrived and been checked. Confirmation adds this
            quantity to your location stock. If an issue was reported, resolve
            it fully before confirming.
          </p>

          <label className="mt-4 flex cursor-pointer items-start gap-3 text-[13px] text-[var(--dark)]">
            <input
              type="checkbox"
              checked={checked}
              disabled={saving || blocked}
              onChange={(event) => {
                setChecked(event.target.checked);
                setError("");
              }}
              className="mt-1 h-4 w-4 accent-green-600"
            />

            <span>
              I have received and checked the full {number(transfer.quantity)}{" "}
              {transfer.unit}.
            </span>
          </label>
        </>
      )}

      {error && (
        <p
          role="alert"
          className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"
        >
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-col gap-3 border-t border-[var(--border)] pt-5 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          disabled={saving}
          onClick={close}
          className="h-[44px] rounded-lg border border-[var(--border)] px-6 text-[13px] font-medium text-blue-600 hover:bg-blue-50"
        >
          Close
        </button>

        {awaiting && (
          <div className="flex flex-col gap-3 sm:flex-row">
            {transfer.status === "IN_TRANSIT" && (
              <button
                type="button"
                disabled={saving || blocked}
                onClick={() => act("ISSUE")}
                className="h-[44px] rounded-lg border border-red-500 px-5 text-[13px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
              >
                Report Issue
              </button>
            )}

            <button
              type="button"
              disabled={saving || blocked || !checked}
              onClick={() => act("RECEIVE")}
              className="flex h-[44px] items-center justify-center gap-2 rounded-lg bg-[#16A34A] px-5 text-[13px] font-semibold text-white hover:bg-[#15803D] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Icon className="text-[20px]">check</Icon>

              {saving ? "Saving..." : "Confirm Receipt"}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

// Main page
export default function StockTransfer() {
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
    stockTransfers,
    sendStockTransfer,
    confirmStockTransfer,
    reportStockTransferIssue,
    getStockSnapshot,
    storageError,
    transfersLoading,
    refreshTransfers,
    operationSaving,
    pendingOperation,
    pendingError,
    retryPendingOperation,
  } = useStockTransfers();
  const [page, setPage] = useState(1);
  const blockTransfer = Boolean(
    storageError ||
    transfersLoading ||
    operationSaving ||
    pendingOperation ||
    pendingError,
  );
  const blockSend = Boolean(
    blockTransfer ||
    locationsLoading ||
    locationsError ||
    materialsLoading ||
    materialsError ||
    stockLoading ||
    stockError,
  );

  const [tab, setTab] = useState("OUTGOING");
  const [filters, setFilters] = useState({ ...EMPTY });
  const [applied, setApplied] = useState({ ...EMPTY });
  const [filterError, setFilterError] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [viewId, setViewId] = useState(null);
  const [success, setSuccess] = useState("");

  const location = (locations ?? []).find(
    (item) =>
      item.code === loggedUser?.assignedLocation && item.isActive !== false,
  );

  const allowed =
    loggedUser?.role === "STORE_MANAGER" && Boolean(loggedUser.id && location);

  const incoming = tab === "INCOMING";

  const destinations = (locations ?? []).filter(
    (item) => item.code !== location?.code && item.isActive !== false,
  );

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
          item.code &&
          item.name &&
          item.active &&
          warehouseStock.some(
            (stock) =>
              stock.locationCode === loggedUser.assignedLocation &&
              stock.materialCode === item.code &&
              Number(stock.quantity) > 0,
          ),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allowed, materials, warehouseStock, loggedUser]);

  const related = useMemo(
    () =>
      allowed
        ? stockTransfers.filter(
            (transfer) =>
              transfer.fromLocationCode === loggedUser.assignedLocation ||
              transfer.toLocationCode === loggedUser.assignedLocation,
          )
        : [],
    [allowed, stockTransfers, loggedUser],
  );

  const tabTransfers = useMemo(
    () =>
      related
        .filter((transfer) =>
          incoming
            ? transfer.toLocationCode === location?.code
            : transfer.fromLocationCode === location?.code,
        )
        .sort((a, b) => Number(b.sequence) - Number(a.sequence)),
    [related, incoming, location?.code],
  );

  const rows = useMemo(() => {
    const query = applied.search.trim().toLowerCase();

    return tabTransfers.filter((transfer) => {
      const matchesSearch =
        !query ||
        transfer.materialCode.toLowerCase().includes(query) ||
        transfer.materialName.toLowerCase().includes(query);

      return (
        matchesSearch &&
        (applied.status === "ALL" || transfer.status === applied.status) &&
        (!applied.fromDate || transfer.sentDate >= applied.fromDate) &&
        (!applied.toDate || transfer.sentDate <= applied.toDate)
      );
    });
  }, [tabTransfers, applied]);

  const pages = Math.max(1, Math.ceil(rows.length / 50));
  const currentPage = Math.min(page, pages);
  const start = (currentPage - 1) * 50;
  const pageRows = rows.slice(start, start + 50);
  const selected = related.find((transfer) => transfer.id === viewId);

  function reset() {
    setPage(1);
    setFilters({ ...EMPTY });
    setApplied({ ...EMPTY });
    setFilterError("");
  }

  function change(event) {
    const { name, value } = event.target;

    setFilters((old) => ({
      ...old,
      [name]: value,
    }));

    setFilterError("");
  }

  function search(event) {
    event.preventDefault();

    if (
      (filters.fromDate && !validDate(filters.fromDate)) ||
      (filters.toDate && !validDate(filters.toDate))
    ) {
      setFilterError("Select valid sent dates.");
      return;
    }

    if (
      filters.fromDate &&
      filters.toDate &&
      filters.fromDate > filters.toDate
    ) {
      setFilterError("Sent From cannot be later than Sent To.");
      return;
    }

    setFilterError("");
    setApplied({ ...filters });
    setPage(1);
  }

  async function send(form) {
    try {
      const transfer = await sendStockTransfer(form);
      setNewOpen(false);
      setTab("OUTGOING");
      reset();
      setSuccess(
        `${transfer.id} saved. Current status: ${LABELS[transfer.status]}. Source stock was deducted once.`,
      );
    } catch (error) {
      if (error.requestPending) {
        setNewOpen(false);
        return;
      }
      throw error;
    }
  }
  async function receive(id, checked) {
    try {
      const transfer = await confirmStockTransfer(id, checked);
      setViewId(null);
      reset();
      setSuccess(
        `${transfer.id} received. Destination stock was updated once.`,
      );
    } catch (error) {
      if (error.requestPending) {
        setViewId(null);
        return;
      }
      throw error;
    }
  }
  async function report(id, reason) {
    try {
      const transfer = await reportStockTransferIssue(id, reason);
      setViewId(null);
      reset();
      setSuccess(
        `${transfer.id} saved. Current status: ${LABELS[transfer.status]}. Reporting an issue does not move stock.`,
      );
    } catch (error) {
      if (error.requestPending) {
        setViewId(null);
        return;
      }
      throw error;
    }
  }
  async function retrySaved() {
    setSuccess("");
    try {
      const transfer = await retryPendingOperation();
      setSuccess(
        `${transfer.id} confirmed. Current status: ${LABELS[transfer.status]}.`,
      );
    } catch (error) {
      setSuccess("");
      setFilterError(error.message);
    }
  }
  if (locationsLoading || locationsError)
    return (
      <StoreManagerLayout>
        <div className="rounded-xl bg-white p-6 text-[var(--dark)]">
          <p role={locationsError ? "alert" : "status"}>
            {locationsError || "Loading assigned location…"}
          </p>
          {locationsError && (
            <button
              type="button"
              onClick={() => refreshLocations()}
              className="mt-3 rounded-lg bg-blue-50 px-4 py-2 text-blue-700"
            >
              Retry locations
            </button>
          )}
        </div>
      </StoreManagerLayout>
    );
  if (!allowed) {
    return (
      <StoreManagerLayout>
        <div className="rounded-xl bg-white p-6">
          <h1 className="text-[22px] font-semibold text-[var(--dark)]">
            {loggedUser?.role !== "STORE_MANAGER"
              ? "Access Denied"
              : "Storage Location Not Assigned"}
          </h1>

          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            Sign in as a Store Manager with a valid assigned location to manage
            transfers.
          </p>
        </div>
      </StoreManagerLayout>
    );
  }

  return (
    <StoreManagerLayout>
      <div className="w-full pb-8">
        <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-center">
          <div>
            <h1 className="text-[30px] font-semibold text-[var(--dark)]">
              Stock Transfers
            </h1>

            <p className="mt-1 text-[14px] text-[var(--secondary)]">
              Track materials sent to and received from other locations.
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
              disabled={blockSend}
              onClick={() => {
                setSuccess("");
                setNewOpen(true);
              }}
              className="flex h-[46px] items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--primary)] px-5 text-[13px] font-semibold text-white hover:bg-[var(--primary-hover)] disabled:opacity-50"
            >
              <Icon className="text-[21px]">add</Icon>
              New Stock Transfer
            </button>
          </div>
        </div>

        {/* Direction tabs */}
        <div
          className="mt-6 flex flex-wrap gap-2"
          role="group"
          aria-label="Transfer direction"
        >
          {[
            ["OUTGOING", "Outgoing Transfers"],
            ["INCOMING", "Incoming Transfers"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              onClick={() => {
                setTab(value);
                reset();
              }}
              className={`rounded-lg border px-5 py-3 text-[13px] font-medium transition ${
                tab === value
                  ? "border-[#12566A] bg-[#12566A] text-white"
                  : "border-[var(--border)] bg-white text-[var(--dark)] hover:bg-[#EAF2FE]"
              }`}
            >
              {label}
            </button>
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

        {transfersLoading && (
          <p role="status" className="mt-4 text-[13px] text-[var(--secondary)]">
            Refreshing transfers…
          </p>
        )}
        {(storageError || stockError || materialsError) && (
          <div
            role="alert"
            className="mt-5 rounded-lg bg-red-50 p-4 text-[13px] text-red-700"
          >
            <p>{storageError || stockError || materialsError}</p>
            <button
              type="button"
              onClick={() => {
                void refreshTransfers();
                void refreshStock();
                void refreshMaterials();
              }}
              className="mt-2 rounded-md bg-white px-3 py-2"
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
            <p>
              {pendingError ||
                "A saved transfer operation needs confirmation. Retry it before entering another operation."}
            </p>
            {pendingOperation && (
              <>
                <p className="mt-2">
                  Saved operation: {pendingOperation.kind}
                  {pendingOperation.targetId
                    ? ` — ${pendingOperation.targetId}`
                    : ""}
                </p>
                <button
                  type="button"
                  disabled={operationSaving}
                  onClick={retrySaved}
                  className="mt-3 rounded-lg bg-[#2563EB] px-4 py-2 font-medium text-white disabled:opacity-50"
                >
                  {operationSaving ? "Checking…" : "Retry saved operation"}
                </button>
              </>
            )}
          </div>
        )}

        {/* Filters */}
        <form
          onSubmit={search}
          className="mt-5 rounded-xl border border-[var(--border)] bg-white p-4 shadow-sm sm:p-5"
        >
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 2xl:grid-cols-[minmax(220px,1.7fr)_minmax(140px,1fr)_minmax(150px,1fr)_minmax(150px,1fr)_auto]">
            <div>
              <label htmlFor="transfer-search" className={labelClass}>
                Material Code / Name
              </label>

              <div className="relative">
                <Icon className="pointer-events-none absolute left-3 top-3 text-[21px] text-[var(--secondary)]">
                  search
                </Icon>

                <input
                  id="transfer-search"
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
              <label htmlFor="transfer-filter-status" className={labelClass}>
                Status
              </label>

              <select
                id="transfer-filter-status"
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
              <label htmlFor="transfer-from-date" className={labelClass}>
                Sent From
              </label>

              <input
                id="transfer-from-date"
                name="fromDate"
                type="date"
                value={filters.fromDate}
                onChange={change}
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="transfer-to-date" className={labelClass}>
                Sent To
              </label>

              <input
                id="transfer-to-date"
                name="toDate"
                type="date"
                value={filters.toDate}
                onChange={change}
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

        {/* Transfer table */}
        <section className="mt-5 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              {incoming ? "Incoming Transfers" : "Outgoing Transfers"}
            </h2>

            <span
              aria-live="polite"
              className="rounded-full bg-[#EAF2FE] px-3 py-1 text-[12px] text-[var(--dark)]"
            >
              {rows.length} {rows.length === 1 ? "Transfer" : "Transfers"}
            </span>
          </div>

          <div className="mt-5 max-h-[540px] overflow-auto">
            <table className="w-full min-w-[1000px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Transfer ID",
                    "Sent On",
                    incoming ? "From Location" : "To Location",
                    "Material",
                    "Quantity",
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
                {pageRows.map((transfer) => (
                  <tr
                    key={transfer.id}
                    className="border-b border-[var(--border)] hover:bg-[#F8FAFD]"
                  >
                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {transfer.id}
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {date(transfer.sentDate)}
                    </td>

                    <td className="px-4 py-4 text-[12px] text-[var(--dark)]">
                      <p>
                        {incoming
                          ? transfer.fromLocationCode
                          : transfer.toLocationCode}
                      </p>

                      <p className="mt-1 text-[var(--secondary)]">
                        {incoming
                          ? transfer.fromLocationName
                          : transfer.toLocationName}
                      </p>
                    </td>

                    <td className="px-4 py-4">
                      <p className="text-[13px] font-medium text-[var(--dark)]">
                        {transfer.materialName}
                      </p>

                      <p className="mt-1 text-[12px] text-[var(--secondary)]">
                        {transfer.materialCode}
                      </p>
                    </td>

                    <td className="whitespace-nowrap px-4 py-4 text-[12px] text-[var(--dark)]">
                      {number(transfer.quantity)} {transfer.unit}
                    </td>

                    <td className="px-4 py-4">
                      <Badge status={transfer.status} />
                    </td>

                    <td className="px-4 py-4">
                      <button
                        type="button"
                        aria-label={`View ${transfer.id}`}
                        onClick={() => setViewId(transfer.id)}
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
                    <td colSpan={7} className="px-4 py-14 text-center">
                      <Icon className="text-[40px] text-[#A8B7CC]">
                        swap_horiz
                      </Icon>

                      <p className="mt-3 text-[15px] font-medium text-[var(--dark)]">
                        {transfersLoading
                          ? "Loading transfers…"
                          : storageError
                            ? "Transfers unavailable"
                            : tabTransfers.length
                              ? "No matching transfers"
                              : "No transfers yet"}
                      </p>

                      <p className="mt-2 text-[13px] text-[var(--secondary)]">
                        {storageError
                          ? "Resolve the message above to view saved transfers."
                          : tabTransfers.length
                            ? "Try another search, status or sent date range."
                            : incoming
                              ? "Transfers sent to your location will appear here."
                              : "Click New Stock Transfer to send materials to another location."}
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-[12px] text-[var(--secondary)]">
            {rows.length
              ? `Showing ${start + 1}–${Math.min(start + 50, rows.length)} of ${rows.length} matching transfers.`
              : "Showing 0 transfers."}
          </p>
          {pages > 1 && (
            <div className="mt-3 flex items-center justify-end gap-3 text-[12px] text-[var(--dark)]">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
                className="rounded-md border border-[var(--border)] px-3 py-2 disabled:opacity-50"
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
                className="rounded-md border border-[var(--border)] px-3 py-2 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          )}
        </section>
      </div>

      {newOpen && (
        <NewTransfer
          key={`${loggedUser.id}-${location.code}`}
          location={location}
          destinations={destinations}
          materials={materialOptions}
          blocked={blockSend}
          getSnapshot={getStockSnapshot}
          onSubmit={send}
          onClose={() => setNewOpen(false)}
        />
      )}

      {selected && (
        <TransferDetails
          key={`${loggedUser.id}-${selected.id}`}
          blocked={blockTransfer}
          transfer={selected}
          locationCode={location.code}
          onClose={() => setViewId(null)}
          onReceive={receive}
          onReport={report}
        />
      )}
    </StoreManagerLayout>
  );
}