import { useMemo, useRef, useState } from "react";
import AdminLayout from "../../layouts/AdminLayout";
import { useInventory } from "../../context/InventoryContext";

const emptyForm = { code: "", name: "", contactNumber: "" };

function Icon({ children }) {
  return (
    <span aria-hidden="true" className="material-symbols-outlined text-[19px]">
      {children}
    </span>
  );
}

export default function StorageLocations() {
  const {
    allLocations,
    locationsLoading,
    locationsError,
    locationDeactivationAvailable,
    refreshLocations,
    addLocation,
    updateLocation,
    setLocationActive,
  } = useInventory();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingLocation, setEditingLocation] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [formData, setFormData] = useState({ ...emptyForm });
  const [errors, setErrors] = useState({});
  const [pageError, setPageError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const filteredLocations = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return allLocations.filter(
      (location) =>
        (!keyword ||
          [location.code, location.name].some((value) =>
            value.toLowerCase().includes(keyword),
          )) &&
        (status === "ALL" || location.isActive === (status === "ACTIVE")),
    );
  }, [allLocations, search, status]);

  function openModal(location = null) {
    if (busy.current) return;
    setEditingLocation(location);
    setFormData(
      location
        ? {
            code: location.code,
            name: location.name,
            contactNumber: location.contactNumber || "",
          }
        : { ...emptyForm },
    );
    setErrors({});
    setMessage("");
    setIsModalOpen(true);
  }
  function closeModal() {
    if (busy.current) return;
    setIsModalOpen(false);
    setEditingLocation(null);
    setErrors({});
  }
  function handleChange(event) {
    const { name, value } = event.target;
    setFormData((previous) => ({ ...previous, [name]: value }));
    setErrors((previous) => ({ ...previous, [name]: "", general: "" }));
  }
  function validate(form) {
    const next = {};
    if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(form.code))
      next.code = "Use 1–20 letters, numbers, hyphens or underscores.";
    if (!form.name || form.name.length > 120)
      next.name = "Enter a location name up to 120 characters.";
    if (!/^0\d{9}$/.test(form.contactNumber))
      next.contactNumber = "Enter a valid 10-digit Sri Lankan contact number.";
    if (
      allLocations.some(
        (location) =>
          location.code === form.code &&
          location.code !== editingLocation?.code,
      )
    )
      next.code = "This location code already exists.";
    if (
      allLocations.some(
        (location) =>
          location.name.trim().toLowerCase() === form.name.toLowerCase() &&
          location.code !== editingLocation?.code,
      )
    )
      next.name = "This location name already exists.";
    return next;
  }
  async function handleSubmit(event) {
    event.preventDefault();
    if (busy.current) return;
    const form = {
      code: formData.code.trim().toUpperCase(),
      name: formData.name.trim(),
      contactNumber: formData.contactNumber.replace(/\s/g, ""),
    };
    const next = validate(form);
    setErrors(next);
    if (Object.keys(next).length) return;
    busy.current = true;
    setSaving(true);
    try {
      const location = editingLocation
        ? await updateLocation(editingLocation.code, {
            ...form,
            version: editingLocation.version,
          })
        : await addLocation(form);
      setIsModalOpen(false);
      setEditingLocation(null);
      setMessage(
        `${location.code} ${editingLocation ? "updated" : "added"} successfully.`,
      );
      setPageError("");
    } catch (error) {
      setErrors({ ...error.fields, general: error.message });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  async function confirmStatus() {
    if (!statusTarget || busy.current) return;
    busy.current = true;
    setSaving(true);
    setPageError("");
    try {
      const location = await setLocationActive(
        statusTarget.code,
        !statusTarget.isActive,
        statusTarget.version,
      );
      setStatusTarget(null);
      setMessage(
        `${location.code} ${location.isActive ? "activated" : "deactivated"} successfully.`,
      );
    } catch (error) {
      setPageError(error.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  const inputClass = (field) =>
    `h-[47px] w-full rounded-lg border px-4 text-[14px] text-[var(--dark)] outline-none placeholder:text-[var(--secondary)] focus:border-[var(--primary)] ${errors[field] ? "border-red-500" : "border-[var(--border)]"}`;

  return (
    <AdminLayout>
      <div>
        <h1 className="text-[34px] font-semibold text-[var(--dark)]">
          Manage Storage Locations
        </h1>
        <p className="mt-1 text-[15px] text-[var(--secondary)]">
          Add and manage storage locations.
        </p>
        {(locationsError || pageError) && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-red-50 p-4 text-[13px] text-red-700"
          >
            <span>{locationsError || pageError}</span>
            <button
              type="button"
              disabled={saving || locationsLoading}
              onClick={() => {
                setPageError("");
                refreshLocations();
              }}
              className="font-semibold disabled:opacity-50"
            >
              Refresh List
            </button>
          </div>
        )}
        {message && (
          <p
            role="status"
            className="mt-4 rounded-lg bg-green-50 p-4 text-[13px] text-green-700"
          >
            {message}
          </p>
        )}
        <div className="mt-8 rounded-xl bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="flex h-[45px] w-full items-center gap-3 rounded-lg border border-[var(--border)] px-4 sm:w-[345px]">
                <Icon>search</Icon>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label="Search location by code or name"
                  placeholder="Search location by code or name"
                  className="w-full bg-transparent text-[14px] text-[var(--dark)] outline-none placeholder:text-[var(--secondary)]"
                />
              </div>
              <select
                value={status}
                onChange={(event) => setStatus(event.target.value)}
                aria-label="Filter location status"
                className="h-[45px] rounded-lg border border-[var(--border)] bg-white px-3 text-[13px] text-[var(--dark)]"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={locationsLoading || saving}
                onClick={() => refreshLocations()}
                className="flex h-[45px] items-center justify-center gap-2 rounded-lg border border-[#C8D6E5] bg-[#EAF2FE] px-4 text-[13px] font-medium text-[#315B91] disabled:opacity-50"
              >
                <Icon>refresh</Icon>Refresh
              </button>
              <button
                type="button"
                disabled={locationsLoading || saving || Boolean(locationsError)}
                onClick={() => openModal()}
                className="flex h-[45px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white transition hover:bg-[var(--primary-hover)] disabled:opacity-50"
              >
                <Icon>add</Icon>Add Location
              </button>
            </div>
          </div>
        </div>
        <section className="mt-4 min-h-[450px] rounded-xl bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              Storage Location List
            </h2>
            <span className="rounded-full bg-[#EAF2FE] px-3 py-1 text-[12px] text-[#315B91]">
              {filteredLocations.length} Locations
            </span>
          </div>
          <div className="max-h-[550px] overflow-auto">
            <table className="w-full min-w-[850px] border-collapse text-center">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Location Code",
                    "Location Name",
                    "Contact No.",
                    "Status",
                    "Actions",
                  ].map((heading) => (
                    <th
                      key={heading}
                      scope="col"
                      className="px-4 py-3 text-[14px] font-semibold text-[var(--dark)]"
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!locationsLoading &&
                  !locationsError &&
                  filteredLocations.map((location) => (
                    <tr
                      key={location.code}
                      className="border-b border-[var(--border)]"
                    >
                      <td className="whitespace-nowrap px-4 py-3 text-[14px] font-medium text-[var(--dark)]">
                        {location.code}
                      </td>
                      <td className="px-4 py-3 text-[14px] font-medium text-[var(--dark)]">
                        {location.name}
                      </td>
                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {location.contactNumber || "—"}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-3 py-1 text-[12px] font-medium ${location.isActive ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-600"}`}
                        >
                          {location.isActive ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => openModal(location)}
                            className="flex items-center gap-1 rounded-md border border-[#C8D6E5] bg-[#F7FAFC] px-3 py-1.5 text-[13px] font-medium text-[#4D6482] hover:bg-[#EDF3F8] disabled:opacity-50"
                          >
                            <Icon>edit</Icon>Edit
                          </button>
                          <button
                            type="button"
                            disabled={
                              saving ||
                              (location.isActive &&
                                !locationDeactivationAvailable)
                            }
                            title={
                              location.isActive &&
                              !locationDeactivationAvailable
                                ? "Stock availability must be verified before deactivation."
                                : undefined
                            }
                            onClick={() => {
                              setPageError("");
                              setMessage("");
                              setStatusTarget(location);
                            }}
                            className={`flex items-center gap-1 rounded-md border px-3 py-1.5 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-40 ${location.isActive ? "border-red-200 bg-red-50 text-red-600 hover:bg-red-100" : "border-green-200 bg-green-50 text-green-700 hover:bg-green-100"}`}
                          >
                            <Icon>
                              {location.isActive ? "block" : "check_circle"}
                            </Icon>
                            {location.isActive ? "Deactivate" : "Activate"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                {(locationsLoading ||
                  locationsError ||
                  filteredLocations.length === 0) && (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-10 text-[14px] text-[var(--secondary)]"
                    >
                      {locationsLoading
                        ? "Loading locations..."
                        : locationsError
                          ? "Locations are unavailable. Refresh to try again."
                          : "No storage locations found."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      {isModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 px-4 py-6">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="location-modal-title"
            className="max-h-[90dvh] w-full max-w-[480px] overflow-y-auto rounded-xl bg-white p-7 shadow-xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="location-modal-title"
                  className="text-[22px] font-semibold text-[var(--dark)]"
                >
                  {editingLocation ? "Edit Location" : "Add Location"}
                </h2>
                <p className="mt-1 text-[14px] text-[var(--secondary)]">
                  {editingLocation
                    ? "Update the storage location details."
                    : "Enter the details of the new location. All fields are required."}
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={closeModal}
                aria-label="Close"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dark)] hover:bg-gray-100"
              >
                <Icon>close</Icon>
              </button>
            </div>
            <form onSubmit={handleSubmit} className="mt-6" noValidate>
              <fieldset disabled={saving} className="space-y-5">
                <div>
                  <label
                    htmlFor="locationCode"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Location Code <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="locationCode"
                    name="code"
                    type="text"
                    value={formData.code}
                    onChange={handleChange}
                    readOnly={Boolean(editingLocation)}
                    maxLength={20}
                    placeholder="e.g. LOC-005"
                    autoComplete="off"
                    className={`${inputClass("code")} ${editingLocation ? "bg-gray-100" : "bg-white"}`}
                  />
                  {errors.code && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.code}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="locationName"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Location Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="locationName"
                    name="name"
                    type="text"
                    value={formData.name}
                    onChange={handleChange}
                    maxLength={120}
                    placeholder="e.g. Kandy"
                    className={`${inputClass("name")} bg-white`}
                  />
                  {errors.name && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.name}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="locationContact"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Contact No. <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="locationContact"
                    name="contactNumber"
                    type="tel"
                    inputMode="tel"
                    value={formData.contactNumber}
                    onChange={handleChange}
                    maxLength={30}
                    placeholder="e.g. 037 746 8968"
                    className={`${inputClass("contactNumber")} bg-white`}
                  />
                  {errors.contactNumber && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.contactNumber}
                    </p>
                  )}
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
              <div className="mt-7 flex justify-end gap-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeModal}
                  className="h-[45px] rounded-lg border border-[var(--border)] bg-[#F7FAFC] px-5 text-[14px] font-medium text-[var(--dark)] hover:bg-gray-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-[45px] rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white hover:bg-[var(--primary-hover)] disabled:opacity-50"
                >
                  {saving
                    ? "Saving..."
                    : editingLocation
                      ? "Update Location"
                      : "Save Location"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {statusTarget && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 px-4">
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="location-status-title"
            className="w-full max-w-[440px] rounded-xl bg-white p-6 shadow-xl"
          >
            <h2
              id="location-status-title"
              className="text-[21px] font-semibold text-[var(--dark)]"
            >
              {statusTarget.isActive ? "Deactivate" : "Activate"} Location?
            </h2>
            <p className="mt-3 text-[14px] leading-6 text-[var(--secondary)]">
              {statusTarget.code} — {statusTarget.name}
            </p>
            <p className="mt-3 text-[13px] leading-6 text-[var(--secondary)]">
              {statusTarget.isActive
                ? "Assigned active users and stock must be cleared before deactivation. The location record and its history will be retained."
                : "This location will become available for user assignments and location selections."}
            </p>
            {pageError && (
              <p
                role="alert"
                className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"
              >
                {pageError}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setStatusTarget(null);
                  setPageError("");
                }}
                className="h-[43px] rounded-lg border border-[var(--border)] px-5 text-[13px] text-[var(--dark)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={confirmStatus}
                className={`h-[43px] rounded-lg px-5 text-[13px] font-medium text-white disabled:opacity-50 ${statusTarget.isActive ? "bg-red-600" : "bg-green-600"}`}
              >
                {saving
                  ? "Saving..."
                  : statusTarget.isActive
                    ? "Deactivate"
                    : "Activate"}
              </button>
            </div>
          </section>
        </div>
      )}
    </AdminLayout>
  );
}
