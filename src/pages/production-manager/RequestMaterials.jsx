import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import ProductionManagerLayout from "../../layouts/ProductionManagerLayout";

import { useUsers } from "../../context/UserContext";
import { useInventory } from "../../context/InventoryContext";
import { useMaterialRequests } from "../../context/MaterialRequestContext";

// CONSTANTS

const REQUEST_STATUSES = [
  { value: "ALL", label: "All" },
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

const emptyForm = () => ({
  materialCode: "",
  quantity: "",
  requiredDate: "",
  reason: "",
});

const labelClass =
  "mb-2 block text-[13px] font-medium text-[var(--dark)]";

const baseInput =
  "h-[46px] w-full rounded-lg border bg-white px-3 " +
  "text-[13px] text-[var(--dark)] outline-none transition " +
  "focus:border-[var(--primary)] focus:ring-2 focus:ring-red-100";

const filterInput =
  `${baseInput} border-[var(--border)]`;

const statusStyles = {
  PENDING: "bg-amber-50 text-amber-700",
  APPROVED: "bg-green-50 text-green-700",
  REJECTED: "bg-red-50 text-red-600",
};

// HELPER FUNCTIONS

function localDateString(value = new Date()) {
  const date =
    value instanceof Date ? value : new Date(value);

  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function formatDate(value) {
  return value
    ? value.split("-").reverse().join("/")
    : "-";
}

function isValidDate(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const [year, month, day] = value
    .split("-")
    .map(Number);

  const date = new Date(0);

  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);

  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

function normalizeMaterial(item) {
  return {
    code: String(
      item.code ?? item.materialCode ?? ""
    ),
    name: String(
      item.name ?? item.materialName ?? ""
    ),
    unit: String(item.unit ?? ""),
    active:
      item.isActive !== false &&
      !["inactive", "disabled"].includes(
        String(item.status ?? "").toLowerCase()
      ),
  };
}

function validateForm(form, material) {
  const errors = {};

  if (
    !material?.active ||
    !material.code ||
    !material.name ||
    !material.unit
  ) {
    errors.materialCode =
      "Please select a valid material.";
  }

  const quantity = Number(form.quantity);

  if (
    !String(form.quantity ?? "").trim() ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  ) {
    errors.quantity =
      "Enter a quantity greater than zero.";
  }

  if (!isValidDate(form.requiredDate)) {
    errors.requiredDate =
      "Please select a valid required date.";
  } else if (
    form.requiredDate < localDateString()
  ) {
    errors.requiredDate =
      "Required date cannot be in the past.";
  }

  const reason = String(form.reason ?? "").trim();

  if (!reason) {
    errors.reason =
      "Please explain why you need this material.";
  } else if (reason.length > 500) {
    errors.reason =
      "Reason cannot exceed 500 characters.";
  }

  return errors;
}

function validateFilters(filters) {
  if (
    filters.fromDate &&
    !isValidDate(filters.fromDate)
  ) {
    return "Select a valid From date.";
  }

  if (
    filters.toDate &&
    !isValidDate(filters.toDate)
  ) {
    return "Select a valid To date.";
  }

  if (
    filters.fromDate &&
    filters.toDate &&
    filters.fromDate > filters.toDate
  ) {
    return "Submitted From cannot be later than Submitted To.";
  }

  return "";
}

function filterRequests(requests, user, filters) {
  if (
    user?.role !== "PRODUCTION_MANAGER" ||
    !user.id ||
    !user.assignedLocation
  ) {
    return [];
  }

  const query = filters.search.trim().toLowerCase();

  return requests
    .filter((request) => {
      if (
        request.requestedBy !== user.id ||
        request.locationCode !== user.assignedLocation
      ) {
        return false;
      }

      const submittedDate =
        request.submittedDate ||
        localDateString(request.createdAt);

      const matchesSearch =
        !query ||
        String(request.materialCode)
          .toLowerCase()
          .includes(query) ||
        String(request.materialName)
          .toLowerCase()
          .includes(query);

      const matchesStatus =
        filters.status === "ALL" ||
        request.status === filters.status;

      const matchesFromDate =
        !filters.fromDate ||
        submittedDate >= filters.fromDate;

      const matchesToDate =
        !filters.toDate ||
        submittedDate <= filters.toDate;

      return (
        matchesSearch &&
        matchesStatus &&
        matchesFromDate &&
        matchesToDate
      );
    })
    .sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) ||
        b.id.localeCompare(a.id)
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

// NEW MATERIAL REQUEST POPUP

function RequestModal({
  location,
  materials,
  onClose,
  onSubmit,
}) {
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const dialogRef = useRef(null);
  const submitting = useRef(false);

  const selectedMaterial = materials.find(
    (item) => item.code === form.materialCode
  );

  useEffect(() => {
    const opener = document.activeElement;
    const previousOverflow =
      document.body.style.overflow;

    document.body.style.overflow = "hidden";

    dialogRef.current
      ?.querySelector("select")
      ?.focus();

    return () => {
      document.body.style.overflow =
        previousOverflow;

      if (
        opener instanceof HTMLElement &&
        opener.isConnected
      ) {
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
        'button:not(:disabled), input:not(:disabled), ' +
          'select:not(:disabled), textarea:not(:disabled), ' +
          '[tabindex="0"]'
      ),
    ].filter(
      (element) => element.getClientRects().length
    );

    const first = controls[0];
    const last = controls[controls.length - 1];

    if (
      event.shiftKey &&
      document.activeElement === first
    ) {
      event.preventDefault();
      last?.focus();
    } else if (
      !event.shiftKey &&
      document.activeElement === last
    ) {
      event.preventDefault();
      first?.focus();
    }
  };

  const handleChange = (event) => {
    const { name, value } = event.target;

    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));

    setErrors((previous) => ({
      ...previous,
      [name]: "",
      general: "",
    }));
  };

  const handleSubmit = (event) => {
    event.preventDefault();

    if (submitting.current) {
      return;
    }

    const validation = validateForm(
      form,
      selectedMaterial
    );

    setErrors(validation);

    if (Object.keys(validation).length) {
      const firstField =
        Object.keys(validation)[0];

      dialogRef.current
        ?.querySelector(`[name="${firstField}"]`)
        ?.focus();

      return;
    }

    submitting.current = true;
    setSaving(true);

    try {
      onSubmit(form);
    } catch (error) {
      setErrors({
        general:
          error?.message ||
          "Could not save the request. Please try again.",
      });

      submitting.current = false;
      setSaving(false);
    }
  };

  const inputClass = (field) =>
    `${baseInput} ${
      errors[field]
        ? "border-red-400"
        : "border-[var(--border)]"
    }`;

  const errorFor = (field) =>
    errors[field] && (
      <p
        id={`request-${field}-error`}
        className="mt-2 text-[12px] text-red-600"
      >
        {errors[field]}
      </p>
    );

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
        aria-labelledby="request-modal-title"
        aria-describedby="request-modal-description"
        onKeyDown={handleKeys}
        className="my-auto max-h-[calc(100dvh-32px)] w-full max-w-[760px] overflow-y-auto rounded-xl bg-white p-5 shadow-2xl sm:p-7"
      >
        {/* POPUP HEADER */}
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-xl bg-[#FDE7EA]">
              <Icon className="text-[28px] text-[var(--primary)]">
                post_add
              </Icon>
            </div>

            <div>
              <h2
                id="request-modal-title"
                className="text-[21px] font-semibold text-[var(--dark)]"
              >
                New Material Request
              </h2>

              <p
                id="request-modal-description"
                className="mt-1 text-[13px] text-[var(--secondary)]"
              >
                Request materials for your production activities.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeModal}
            disabled={saving}
            aria-label="Close request form"
            className="rounded-md p-1 text-[var(--secondary)] hover:bg-[#F4F8FC] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
          >
            <Icon className="text-[24px]">
              close
            </Icon>
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <fieldset
            disabled={saving}
            className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2"
          >
            {/* MATERIAL */}
            <div>
              <label
                htmlFor="request-material"
                className={labelClass}
              >
                Material{" "}
                <span className="text-red-600">*</span>
              </label>

              <select
                id="request-material"
                name="materialCode"
                value={form.materialCode}
                onChange={handleChange}
                className={inputClass("materialCode")}
                required
                aria-invalid={Boolean(errors.materialCode)}
                aria-describedby={
                  errors.materialCode
                    ? "request-materialCode-error"
                    : undefined
                }
              >
                <option value="">
                  Select Material
                </option>

                {materials.map((material) => (
                  <option
                    key={material.code}
                    value={material.code}
                  >
                    {material.code} - {material.name}
                  </option>
                ))}
              </select>

              {errorFor("materialCode")}

              {!materials.length && (
                <p className="mt-2 text-[12px] text-amber-700">
                  No active materials are registered.
                </p>
              )}
            </div>

            {/* STORAGE LOCATION */}
            <div>
              <label
                htmlFor="request-location"
                className={labelClass}
              >
                Storage Location
              </label>

              <input
                id="request-location"
                readOnly
                value={`${location.code} - ${location.name}`}
                className={`${baseInput} border-[var(--border)] !bg-[#F3F6FA] !text-[var(--secondary)]`}
              />

              <p className="mt-2 text-[11px] text-[var(--secondary)]">
                Automatically assigned from your account.
              </p>
            </div>

            {/* QUANTITY AND UNIT */}
            <div>
              <div className="grid grid-cols-[minmax(0,1fr)_90px] gap-3">
                <div>
                  <label
                    htmlFor="request-quantity"
                    className={labelClass}
                  >
                    Quantity Required{" "}
                    <span className="text-red-600">*</span>
                  </label>

                  <input
                    id="request-quantity"
                    name="quantity"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Enter quantity"
                    value={form.quantity}
                    onChange={handleChange}
                    className={inputClass("quantity")}
                    required
                    aria-invalid={Boolean(errors.quantity)}
                    aria-describedby={
                      errors.quantity
                        ? "request-quantity-error"
                        : undefined
                    }
                  />
                </div>

                <div>
                  <label
                    htmlFor="request-unit"
                    className={labelClass}
                  >
                    Unit
                  </label>

                  <input
                    id="request-unit"
                    readOnly
                    value={selectedMaterial?.unit || "-"}
                    className={`${baseInput} border-[var(--border)] !bg-[#F3F6FA] !text-[var(--secondary)]`}
                  />
                </div>
              </div>

              {errorFor("quantity")}
            </div>

            {/* REQUIRED DATE */}
            <div>
              <label
                htmlFor="request-required-date"
                className={labelClass}
              >
                Required By{" "}
                <span className="text-red-600">*</span>
              </label>

              <input
                id="request-required-date"
                name="requiredDate"
                type="date"
                min={localDateString()}
                value={form.requiredDate}
                onChange={handleChange}
                className={inputClass("requiredDate")}
                required
                aria-invalid={Boolean(errors.requiredDate)}
                aria-describedby={
                  errors.requiredDate
                    ? "request-requiredDate-error"
                    : undefined
                }
              />

              {errorFor("requiredDate")}
            </div>

            {/* REASON */}
            <div className="sm:col-span-2">
              <label
                htmlFor="request-reason"
                className={labelClass}
              >
                Reason / Production Details{" "}
                <span className="text-red-600">*</span>
              </label>

              <div className="relative">
                <textarea
                  id="request-reason"
                  name="reason"
                  rows={4}
                  maxLength={500}
                  value={form.reason}
                  onChange={handleChange}
                  placeholder="Example: Cotton fabric required for the next school uniform production batch..."
                  required
                  aria-invalid={Boolean(errors.reason)}
                  aria-describedby={
                    errors.reason
                      ? "request-reason-error"
                      : undefined
                  }
                  className={`min-h-[120px] w-full resize-y rounded-lg border p-4 pb-9 text-[13px] text-[var(--dark)] outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-red-100 ${
                    errors.reason
                      ? "border-red-400"
                      : "border-[var(--border)]"
                  }`}
                />

                <span className="pointer-events-none absolute bottom-4 right-4 text-[12px] text-[var(--secondary)]">
                  {form.reason.length}/500
                </span>
              </div>

              {errorFor("reason")}
            </div>
          </fieldset>

          {errors.general && (
            <p
              role="alert"
              className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"
            >
              {errors.general}
            </p>
          )}

          {/* POPUP BUTTONS */}
          <div className="mt-6 flex flex-col-reverse justify-end gap-3 border-t border-[var(--border)] pt-5 sm:flex-row">
            <button
              type="button"
              onClick={closeModal}
              disabled={saving}
              className="h-[44px] rounded-lg border border-[var(--border)] px-6 text-[13px] font-medium text-[var(--dark)] hover:bg-[#F4F8FC]"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={saving || !materials.length}
              className="flex h-[44px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-[13px] font-semibold text-white hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Icon className="text-[20px]">
                send
              </Icon>

              {saving
                ? "Submitting..."
                : "Submit Request"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

// REQUEST MATERIALS PAGE

export default function RequestMaterials() {
  const { loggedUser } = useUsers();
  const { materials, locations } = useInventory();

  const {
    requests,
    submitRequest,
    loadError,
  } = useMaterialRequests();

  const [filters, setFilters] = useState({
    ...EMPTY_FILTERS,
  });

  const [appliedFilters, setAppliedFilters] = useState({
    ...EMPTY_FILTERS,
  });

  const [filterError, setFilterError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [success, setSuccess] = useState("");

  const location = (locations ?? []).find(
    (item) =>
      item.code === loggedUser?.assignedLocation
  );

  const activeMaterials = useMemo(() => {
    return (materials ?? [])
      .map(normalizeMaterial)
      .filter(
        (item) =>
          item.active &&
          item.code &&
          item.name &&
          item.unit
      )
      .sort((a, b) =>
        a.name.localeCompare(b.name)
      );
  }, [materials]);

  const ownRequests = useMemo(
    () =>
      filterRequests(
        requests,
        loggedUser,
        EMPTY_FILTERS
      ),
    [requests, loggedUser]
  );

  const filteredRequests = useMemo(
    () =>
      filterRequests(
        requests,
        loggedUser,
        appliedFilters
      ),
    [requests, loggedUser, appliedFilters]
  );

  const handleFilterChange = (event) => {
    const { name, value } = event.target;

    setFilters((previous) => ({
      ...previous,
      [name]: value,
    }));

    setFilterError("");
  };

  const applyFilters = (nextFilters) => {
    const error = validateFilters(nextFilters);

    setFilterError(error);

    if (error) {
      return;
    }

    setFilters({ ...nextFilters });
    setAppliedFilters({ ...nextFilters });
  };

  const clearFilters = () => {
    setFilters({ ...EMPTY_FILTERS });
    setAppliedFilters({ ...EMPTY_FILTERS });
    setFilterError("");
  };

  const handleRequestSubmit = (form) => {
    const request = submitRequest(form);

    setModalOpen(false);
    clearFilters();

    setSuccess(
      `${request.id} saved successfully. Status: Pending.`
    );
  };

  if (
    loggedUser?.role !== "PRODUCTION_MANAGER" ||
    !location
  ) {
    return (
      <ProductionManagerLayout>
        <div className="rounded-xl border border-[var(--border)] bg-white p-6 shadow-sm">
          <h1 className="text-[22px] font-semibold text-[var(--dark)]">
            {loggedUser?.role !== "PRODUCTION_MANAGER"
              ? "Access Denied"
              : "Storage Location Not Assigned"}
          </h1>

          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            {loggedUser?.role !== "PRODUCTION_MANAGER"
              ? "Sign in as a Production Manager to request materials."
              : "Please contact the administrator to assign a valid storage location."}
          </p>
        </div>
      </ProductionManagerLayout>
    );
  }

  return (
    <ProductionManagerLayout>
      <div className="w-full pb-8">
        {/* PAGE HEADER */}
        <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-center">
          <div>
            <h1 className="text-[30px] font-semibold text-[var(--dark)]">
              My Material Requests
            </h1>

            <p className="mt-1 text-[14px] text-[var(--secondary)]">
              Track your material requests and their approval status.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {/* LOCATION */}
            <div className="flex items-center gap-3 rounded-xl border border-[#E5EDFA] bg-[#EAF2FE] px-4 py-3">
              <Icon className="text-[25px] text-[#315B91]">
                location_on
              </Icon>

              <div className="border-l border-[#C4D6F1] pl-3">
                <p className="text-[11px] text-[var(--secondary)]">
                  Your Storage Location
                </p>

                <p className="text-[13px] font-semibold text-[var(--dark)]">
                  {location.code} - {location.name}
                </p>
              </div>
            </div>

            {/* OPEN POPUP */}
            <button
              type="button"
              disabled={Boolean(loadError)}
              onClick={() => {
                setSuccess("");
                setModalOpen(true);
              }}
              className="flex h-[46px] items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--primary)] px-5 text-[13px] font-semibold text-white transition hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Icon className="text-[22px]">
                add
              </Icon>

              Make Material Request
            </button>
          </div>
        </div>

        {/* SUCCESS */}
        {success && (
          <div
            role="status"
            className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-[13px] text-green-700"
          >
            <span className="flex items-center gap-2">
              <Icon className="text-[20px]">
                check_circle
              </Icon>

              {success}
            </span>

            <button
              type="button"
              aria-label="Dismiss success message"
              onClick={() => setSuccess("")}
              className="rounded p-1 hover:bg-green-100"
            >
              <Icon className="text-[18px]">
                close
              </Icon>
            </button>
          </div>
        )}

        {/* STORAGE ERROR */}
        {loadError && (
          <p
            role="alert"
            className="mt-5 rounded-lg bg-red-50 p-4 text-[13px] text-red-700"
          >
            {loadError}
          </p>
        )}

        {/* FILTER FORM */}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters(filters);
          }}
          className="mt-6 rounded-xl border border-[var(--border)] bg-white p-4 shadow-sm sm:p-5"
        >
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 2xl:grid-cols-[minmax(220px,1.7fr)_minmax(140px,1fr)_minmax(150px,1fr)_minmax(150px,1fr)_auto]">
            {/* MATERIAL SEARCH */}
            <div>
              <label
                htmlFor="requests-search"
                className={labelClass}
              >
                Material Code / Name
              </label>

              <div className="relative">
                <Icon className="pointer-events-none absolute left-3 top-3 text-[21px] text-[var(--secondary)]">
                  search
                </Icon>

                <input
                  id="requests-search"
                  name="search"
                  type="search"
                  value={filters.search}
                  onChange={handleFilterChange}
                  placeholder="Search material code or name..."
                  className={`${filterInput} pl-10`}
                />
              </div>
            </div>

            {/* STATUS DROPDOWN */}
            <div>
              <label
                htmlFor="requests-status"
                className={labelClass}
              >
                Status
              </label>

              <select
                id="requests-status"
                name="status"
                value={filters.status}
                onChange={handleFilterChange}
                className={filterInput}
              >
                {REQUEST_STATUSES.map((status) => (
                  <option
                    key={status.value}
                    value={status.value}
                  >
                    {status.value === "ALL"
                      ? "All Statuses"
                      : status.label}
                  </option>
                ))}
              </select>
            </div>

            {/* FROM DATE */}
            <div>
              <label
                htmlFor="requests-from"
                className={labelClass}
              >
                Submitted From
              </label>

              <input
                id="requests-from"
                name="fromDate"
                type="date"
                value={filters.fromDate}
                onChange={handleFilterChange}
                className={filterInput}
              />
            </div>

            {/* TO DATE */}
            <div>
              <label
                htmlFor="requests-to"
                className={labelClass}
              >
                Submitted To
              </label>

              <input
                id="requests-to"
                name="toDate"
                type="date"
                value={filters.toDate}
                onChange={handleFilterChange}
                className={filterInput}
              />
            </div>

            {/* FILTER BUTTONS */}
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
            <p
              role="alert"
              className="mt-3 text-[13px] text-red-600"
            >
              {filterError}
            </p>
          )}
        </form>

        {/* REQUEST LIST */}
        <section
          aria-labelledby="my-requests-title"
          className="mt-5 rounded-xl border border-[var(--border)] bg-white p-5 shadow-sm"
        >
          <div className="flex items-center justify-between gap-3">
            <h2
              id="my-requests-title"
              className="text-[21px] font-semibold text-[var(--dark)]"
            >
              My Requests
            </h2>

            <span
              aria-live="polite"
              className="rounded-full bg-[#EAF2FE] px-3 py-1 text-[12px] font-medium text-[var(--dark)]"
            >
              {filteredRequests.length}{" "}
              {filteredRequests.length === 1
                ? "Request"
                : "Requests"}
            </span>
          </div>

          <div className="mt-5 max-h-[540px] overflow-auto">
            <table className="w-full min-w-[1000px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Request ID",
                    "Submitted",
                    "Material",
                    "Quantity",
                    "Required By",
                    "Reason",
                    "Status",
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
                {filteredRequests.map((request) => (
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
                          localDateString(request.createdAt)
                      )}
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

                    <td className="min-w-[190px] max-w-[320px] whitespace-pre-wrap break-words px-4 py-4 text-[12px] leading-6 text-[var(--dark)]">
                      {request.reason}
                    </td>

                    <td className="px-4 py-4">
                      <span
                        className={`inline-flex rounded-full px-3 py-1 text-[12px] font-medium ${
                          statusStyles[request.status] ||
                          "bg-gray-100 text-gray-700"
                        }`}
                      >
                        {REQUEST_STATUSES.find(
                          (status) =>
                            status.value === request.status
                        )?.label || request.status}
                      </span>
                    </td>
                  </tr>
                ))}

                {/* EMPTY STATE */}
                {!filteredRequests.length && (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-14 text-center"
                    >
                      <Icon className="text-[40px] text-[#A8B7CC]">
                        assignment
                      </Icon>

                      <p className="mt-3 text-[15px] font-medium text-[var(--dark)]">
                        {loadError
                          ? "Requests unavailable"
                          : ownRequests.length
                            ? "No matching requests"
                            : "No material requests yet"}
                      </p>

                      <p className="mt-2 text-[13px] text-[var(--secondary)]">
                        {loadError
                          ? "Resolve the message above to view saved requests."
                          : ownRequests.length
                            ? "Try another search, status or submitted date range."
                            : "Click Make Material Request to submit your first request."}
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-[12px] text-[var(--secondary)]">
            {filteredRequests.length
              ? `Showing 1–${filteredRequests.length} of ${filteredRequests.length} matching requests.`
              : "Showing 0 requests."}
          </p>
        </section>
      </div>

      {/* REQUEST POPUP */}
      {modalOpen && (
        <RequestModal
          key={`${loggedUser.id}-${location.code}`}
          location={location}
          materials={activeMaterials}
          onClose={() => setModalOpen(false)}
          onSubmit={handleRequestSubmit}
        />
      )}
    </ProductionManagerLayout>
  );
}