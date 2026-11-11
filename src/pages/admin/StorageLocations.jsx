
import { useMemo, useState } from "react";
import AdminLayout from "../../layouts/AdminLayout";
import { useInventory } from "../../context/InventoryContext";

const emptyForm = {
  code: "",
  name: "",
  contactNumber: "",
};

function StorageLocations() {
  const { locations, setLocations } = useInventory();

  const [search, setSearch] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingLocation, setEditingLocation] = useState(null);
  const [deleteLocation, setDeleteLocation] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [errors, setErrors] = useState({});

  // SEARCH LOCATIONS
  const filteredLocations = useMemo(() => {
    const keyword = search.trim().toLowerCase();

    return locations.filter((location) => {
      return (
        location.code.toLowerCase().includes(keyword) ||
        location.name.toLowerCase().includes(keyword)
      );
    });
  }, [locations, search]);

  // OPEN ADD MODAL
  const openAddModal = () => {
    setEditingLocation(null);
    setFormData({ ...emptyForm });
    setErrors({});
    setIsModalOpen(true);
  };

  // OPEN EDIT MODAL
  const openEditModal = (location) => {
    setEditingLocation(location);

    setFormData({
      code: location.code,
      name: location.name,
      contactNumber: location.contactNumber,
    });

    setErrors({});
    setIsModalOpen(true);
  };

  // CLOSE MODAL
  const closeModal = () => {
    setIsModalOpen(false);
    setEditingLocation(null);
    setErrors({});
  };

  // FORM INPUT CHANGES
  const handleChange = (e) => {
    const { name, value } = e.target;

    setFormData((previous) => ({
      ...previous,
      [name]: value,
    }));

    setErrors((previous) => ({
      ...previous,
      [name]: "",
    }));
  };

  // VALIDATE LOCATION
  const validateForm = () => {
    const newErrors = {};

    const code = formData.code.trim().toUpperCase();
    const name = formData.name.trim();
    const phone = formData.contactNumber.replace(/\s/g, "");

    if (!code) {
      newErrors.code = "Location code is required.";
    }

    if (!name) {
      newErrors.name = "Location name is required.";
    }

    if (!phone) {
      newErrors.contactNumber = "Contact number is required.";
    } else if (!/^0\d{9}$/.test(phone)) {
      newErrors.contactNumber =
        "Enter a valid 10-digit Sri Lankan contact number.";
    }

    // DUPLICATE LOCATION CODE
    const duplicateCode = locations.some((location) => {
      return (
        location.code.toUpperCase() === code &&
        location.code !== editingLocation?.code
      );
    });

    if (duplicateCode) {
      newErrors.code = "This location code already exists.";
    }

    // DUPLICATE LOCATION NAME
    const duplicateName = locations.some((location) => {
      return (
        location.name.toLowerCase() === name.toLowerCase() &&
        location.code !== editingLocation?.code
      );
    });

    if (duplicateName) {
      newErrors.name = "This location name already exists.";
    }

    setErrors(newErrors);

    return Object.keys(newErrors).length === 0;
  };

  // SAVE / UPDATE LOCATION
  const handleSubmit = (e) => {
    e.preventDefault();

    if (!validateForm()) return;

    const locationData = {
      code: formData.code.trim().toUpperCase(),
      name: formData.name.trim(),
      contactNumber: formData.contactNumber.replace(/\s/g, ""),
    };

    if (editingLocation) {
      setLocations((previous) =>
        previous.map((location) =>
          location.code === editingLocation.code
            ? locationData
            : location
        )
      );
    } else {
      setLocations((previous) => [...previous, locationData]);
    }

    closeModal();
  };

  // DELETE LOCATION
  const confirmDelete = () => {
    if (!deleteLocation) return;

    setLocations((previous) =>
      previous.filter(
        (location) => location.code !== deleteLocation.code
      )
    );

    setDeleteLocation(null);
  };

  const inputClass = (field) =>
    `h-[47px] w-full rounded-lg border bg-white px-4
     text-[14px] text-[var(--dark)] outline-none
     placeholder:text-[var(--secondary)]
     focus:border-[var(--primary)]
     ${
       errors[field]
         ? "border-red-500"
         : "border-[var(--border)]"
     }`;

  return (
    <AdminLayout>
      <div>
        {/* PAGE HEADER */}
        <h1 className="text-[34px] font-semibold text-[var(--dark)]">
          Manage Storage Locations
        </h1>

        <p className="mt-1 text-[15px] text-[var(--secondary)]">
          Add and manage storage locations.
        </p>

        {/* SEARCH AND ADD */}
        <div className="mt-8 rounded-xl bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex h-[45px] w-full items-center gap-3 rounded-lg border border-[var(--border)] px-4 sm:max-w-[345px]">
              <span className="material-symbols-outlined text-[22px] text-[var(--secondary)]">
                search
              </span>

              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search location by code or name"
                className="w-full bg-transparent text-[14px] text-[var(--dark)] outline-none placeholder:text-[var(--secondary)]"
              />
            </div>

            <button
              type="button"
              onClick={openAddModal}
              className="flex h-[45px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white transition hover:bg-[var(--primary-hover)]"
            >
              <span className="material-symbols-outlined text-[21px]">
                add
              </span>
              Add Location
            </button>
          </div>
        </div>

        {/* LOCATION TABLE */}
        <div className="mt-4 min-h-[450px] rounded-xl bg-white p-3 shadow-sm">
          <h2 className="mb-3 text-[21px] font-semibold text-[var(--dark)]">
            Storage Location List
          </h2>

          <div className="max-h-[550px] overflow-auto">
            <table className="w-full min-w-[750px] border-collapse text-center">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Location Code",
                    "Location Name",
                    "Contact No.",
                    "Actions",
                  ].map((heading) => (
                    <th
                      key={heading}
                      className="px-4 py-3 text-[14px] font-semibold text-[var(--dark)]"
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {filteredLocations.length > 0 ? (
                  filteredLocations.map((location) => (
                    <tr
                      key={location.code}
                      className="border-b border-[var(--border)]"
                    >
                      <td className="px-4 py-3 text-[14px] font-medium text-[var(--dark)]">
                        {location.code}
                      </td>

                      <td className="px-4 py-3 text-[14px] font-medium text-[var(--dark)]">
                        {location.name}
                      </td>

                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {location.contactNumber}
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(location)}
                            className="flex items-center gap-1 rounded-md border border-[#C8D6E5] bg-[#F7FAFC] px-3 py-1.5 text-[13px] font-medium text-[#4D6482] hover:bg-[#EDF3F8]"
                          >
                            <span className="material-symbols-outlined text-[18px]">
                              edit
                            </span>
                            Edit
                          </button>

                          <button
                            type="button"
                            onClick={() => setDeleteLocation(location)}
                            className="flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-[13px] font-medium text-red-600 hover:bg-red-100"
                          >
                            <span className="material-symbols-outlined text-[18px]">
                              delete
                            </span>
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-4 py-10 text-[14px] text-[var(--secondary)]"
                    >
                      No storage locations found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ADD / EDIT LOCATION MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="location-modal-title"
            className="max-h-[90vh] w-full max-w-[480px] overflow-y-auto rounded-xl bg-white p-7 shadow-xl"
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
                onClick={closeModal}
                aria-label="Close"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-gray-100"
              >
                <span className="material-symbols-outlined text-[25px]">
                  close
                </span>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-6" noValidate>
              {/* LOCATION CODE */}
              <div className="mb-5">
                <label
                  htmlFor="locationCode"
                  className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                >
                  Location Code
                  <span className="text-red-500">*</span>
                </label>

                <input
                  id="locationCode"
                  type="text"
                  name="code"
                  value={formData.code}
                  onChange={handleChange}
                  readOnly={Boolean(editingLocation)}
                  placeholder="e.g. LOC-001"
                  className={`${inputClass("code")} ${
                    editingLocation ? "bg-gray-100" : ""
                  }`}
                />

                {errors.code && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.code}
                  </p>
                )}
              </div>

              {/* LOCATION NAME */}
              <div className="mb-5">
                <label
                  htmlFor="locationName"
                  className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                >
                  Location Name
                  <span className="text-red-500">*</span>
                </label>

                <input
                  id="locationName"
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  placeholder="e.g. Kandy"
                  className={inputClass("name")}
                />

                {errors.name && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.name}
                  </p>
                )}
              </div>

              {/* CONTACT NUMBER */}
              <div className="mb-8">
                <label
                  htmlFor="locationContact"
                  className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                >
                  Contact No.
                  <span className="text-red-500">*</span>
                </label>

                <input
                  id="locationContact"
                  type="tel"
                  name="contactNumber"
                  value={formData.contactNumber}
                  onChange={handleChange}
                  placeholder="e.g. 037 746 8968"
                  className={inputClass("contactNumber")}
                />

                {errors.contactNumber && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.contactNumber}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={closeModal}
                  className="h-[45px] rounded-lg border border-[var(--border)] bg-[#F7FAFC] px-5 text-[14px] font-medium text-[var(--dark)] hover:bg-gray-100"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="h-[45px] rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white hover:bg-[var(--primary-hover)]"
                >
                  {editingLocation ? "Update Location" : "Save Location"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION */}
      {deleteLocation && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 px-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-location-title"
            className="w-full max-w-[420px] rounded-xl bg-white p-6 shadow-xl"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-100">
              <span className="material-symbols-outlined text-[28px] text-red-600">
                delete
              </span>
            </div>

            <h2
              id="delete-location-title"
              className="mt-4 text-[21px] font-semibold text-[var(--dark)]"
            >
              Delete Location?
            </h2>

            <p className="mt-2 text-[14px] leading-6 text-[var(--secondary)]">
              Are you sure you want to delete{" "}
              <span className="font-semibold text-[var(--dark)]">
                {deleteLocation.name} ({deleteLocation.code})
              </span>
              ? This action cannot be undone.
            </p>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteLocation(null)}
                className="h-[43px] rounded-lg border border-[var(--border)] px-5 text-[14px] font-medium text-[var(--dark)]"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={confirmDelete}
                className="h-[43px] rounded-lg bg-red-600 px-5 text-[14px] font-medium text-white hover:bg-red-700"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}

export default StorageLocations;
