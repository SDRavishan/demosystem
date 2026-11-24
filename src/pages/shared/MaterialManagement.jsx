import { useMemo, useRef, useState } from "react";
import { useInventory } from "../../context/InventoryContext";
import { useUsers } from "../../context/UserContext";

const EMPTY = {
  code: "",
  name: "",
  categoryCode: "",
  unit: "",
  minimumStock: "",
};
function Icon({ children }) {
  return (
    <span aria-hidden="true" className="material-symbols-outlined text-[19px]">
      {children}
    </span>
  );
}

export default function MaterialManagement({ Layout }) {
  const {
    categories,
    categoriesLoading,
    categoriesError,
    refreshCategories,
    materials,
    materialsLoading,
    materialsError,
    materialDeletionAvailable,
    refreshMaterials,
    addMaterial,
    updateMaterial,
    deleteMaterial,
  } = useInventory();
  const { loggedUser } = useUsers();
  const canManage = ["ADMIN", "STORE_MANAGER"].includes(loggedUser?.role);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [unitFilter, setUnitFilter] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [formData, setFormData] = useState({ ...EMPTY });
  const [errors, setErrors] = useState({});
  const [pageError, setPageError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const catalogUnavailable = categoriesLoading || Boolean(categoriesError);

  const units = useMemo(
    () =>
      [
        ...new Set([
          ...materials.map((material) => material.unit),
          ...categories.map((category) => category.defaultUnit),
        ]),
      ].sort(),
    [materials, categories],
  );
  const filteredMaterials = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return materials.filter(
      (material) =>
        (!keyword ||
          [material.code, material.name].some((value) =>
            value.toLowerCase().includes(keyword),
          )) &&
        (!categoryFilter || material.categoryCode === categoryFilter) &&
        (!unitFilter || material.unit === unitFilter),
    );
  }, [materials, search, categoryFilter, unitFilter]);

  async function reload() {
    setPageError("");
    await Promise.all([refreshMaterials(), refreshCategories()]);
  }
  function openModal(material = null) {
    if (busy.current || !canManage || catalogUnavailable) return;
    setEditingMaterial(material);
    setFormData(
      material
        ? {
            code: material.code,
            name: material.name,
            categoryCode: material.categoryCode,
            unit: material.unit,
            minimumStock: String(material.minimumStock),
          }
        : { ...EMPTY },
    );
    setErrors({});
    setMessage("");
    setIsModalOpen(true);
  }
  function closeModal() {
    if (busy.current) return;
    setIsModalOpen(false);
    setEditingMaterial(null);
    setErrors({});
  }
  function change(event) {
    const { name, value } = event.target;
    if (name === "categoryCode") {
      const category = categories.find((item) => item.code === value);
      setFormData((old) => ({
        ...old,
        categoryCode: value,
        unit: editingMaterial ? old.unit : category?.defaultUnit || "",
      }));
      setErrors((old) => ({ ...old, categoryCode: "", unit: "", general: "" }));
    } else {
      setFormData((old) => ({ ...old, [name]: value }));
      setErrors((old) => ({ ...old, [name]: "", general: "" }));
    }
  }
  async function save(event) {
    event.preventDefault();
    if (busy.current || !canManage) return;
    const form = {
      code: formData.code.trim().toUpperCase(),
      name: formData.name.trim(),
      categoryCode: formData.categoryCode,
      unit: formData.unit,
      minimumStock: Number(formData.minimumStock),
    };
    const next = {};
    if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(form.code))
      next.code = "Use 1–20 letters, numbers, hyphens or underscores.";
    if (!form.name || form.name.length > 120)
      next.name = "Enter a material name up to 120 characters.";
    if (!categories.some((category) => category.code === form.categoryCode))
      next.categoryCode = "Select an existing category.";
    if (!form.unit) next.unit = "Select a category to set the unit.";
    if (
      !String(formData.minimumStock).trim() ||
      !Number.isFinite(form.minimumStock) ||
      form.minimumStock <= 0 ||
      form.minimumStock > 999999999.999 ||
      !/^(0|[1-9]\d*)(\.\d{1,3})?$/.test(String(form.minimumStock))
    )
      next.minimumStock =
        "Use a positive value up to 999999999.999, with at most 3 decimal places.";
    if (
      materials.some(
        (material) =>
          material.code.toUpperCase() === form.code &&
          material.code !== editingMaterial?.code,
      )
    )
      next.code = "This material code already exists.";
    setErrors(next);
    if (Object.keys(next).length) return;
    busy.current = true;
    setSaving(true);
    try {
      const material = editingMaterial
        ? await updateMaterial(editingMaterial.code, {
            ...form,
            version: editingMaterial.version,
          })
        : await addMaterial(form);
      setIsModalOpen(false);
      setEditingMaterial(null);
      setPageError("");
      setMessage(
        `${material.code} ${editingMaterial ? "updated" : "added"} successfully.`,
      );
    } catch (error) {
      setErrors({ ...error.fields, general: error.message });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  async function confirmDelete() {
    if (!deleteTarget || busy.current || !canManage) return;
    busy.current = true;
    setSaving(true);
    setPageError("");
    try {
      await deleteMaterial(deleteTarget.code, deleteTarget.version);
      setMessage(`${deleteTarget.code} deleted successfully.`);
      setDeleteTarget(null);
    } catch (error) {
      setPageError(error.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  const inputClass = (field) =>
    `h-[47px] w-full rounded-lg border px-4 text-[14px] text-[var(--dark)] outline-none focus:border-[var(--primary)] ${errors[field] ? "border-red-500" : "border-[var(--border)]"}`;

  return (
    <Layout>
      <div>
        <h1 className="text-[34px] font-semibold text-[var(--dark)]">
          Material Management
        </h1>
        <p className="mt-1 text-[15px] text-[var(--secondary)]">
          Add, view and manage material details.
        </p>
        {(materialsError || categoriesError || pageError) && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-red-50 p-4 text-[13px] text-red-700"
          >
            <span>{materialsError || categoriesError || pageError}</span>
            <button
              type="button"
              disabled={saving || materialsLoading || categoriesLoading}
              onClick={reload}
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
        {!categoriesLoading && !categoriesError && categories.length === 0 && (
          <p className="mt-4 rounded-lg bg-blue-50 p-4 text-[13px] text-blue-700">
            Add a category in Categories before adding a material.
          </p>
        )}
        <div className="mt-8 rounded-xl bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex h-[45px] w-full items-center gap-3 rounded-lg border border-[var(--border)] px-4 xl:max-w-[345px]">
              <Icon>search</Icon>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Search materials by code or name"
                placeholder="Search materials by code or name"
                className="w-full bg-transparent text-[14px] text-[var(--dark)] outline-none placeholder:text-[var(--secondary)]"
              />
            </div>
            <div className="flex flex-wrap gap-3">
              <select
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value)}
                aria-label="Filter by category"
                className="h-[45px] min-w-[165px] rounded-lg border border-[var(--border)] bg-white px-3 text-[13px] text-[var(--dark)]"
              >
                <option value="">All Categories</option>
                {categories.map((category) => (
                  <option key={category.code} value={category.code}>
                    {category.name}
                  </option>
                ))}
              </select>
              <select
                value={unitFilter}
                onChange={(event) => setUnitFilter(event.target.value)}
                aria-label="Filter by unit"
                className="h-[45px] min-w-[110px] rounded-lg border border-[var(--border)] bg-white px-3 text-[13px] text-[var(--dark)]"
              >
                <option value="">All Units</option>
                {units.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setCategoryFilter("");
                  setUnitFilter("");
                }}
                className="h-[45px] rounded-lg border border-[#C8D6E5] bg-[#EAF2FE] px-3 text-[12px] text-[#315B91]"
              >
                Clear Filters
              </button>
              <button
                type="button"
                disabled={saving || materialsLoading || categoriesLoading}
                onClick={reload}
                aria-label="Refresh materials and categories"
                className="flex h-[45px] items-center justify-center rounded-lg border border-[#C8D6E5] bg-[#EAF2FE] px-3 text-[#315B91] disabled:opacity-50"
              >
                <Icon>refresh</Icon>
              </button>
              {canManage && (
                <button
                  type="button"
                  disabled={
                    saving ||
                    materialsLoading ||
                    Boolean(materialsError) ||
                    catalogUnavailable ||
                    categories.length === 0
                  }
                  onClick={() => openModal()}
                  className="flex h-[45px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-5 text-[14px] font-medium text-white hover:bg-[var(--primary-hover)] disabled:opacity-50"
                >
                  <Icon>add</Icon>Add Material
                </button>
              )}
            </div>
          </div>
        </div>
        <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              Material List
            </h2>
            <span className="rounded-full bg-[#EAF2FE] px-3 py-1 text-[12px] text-[#315B91]">
              {filteredMaterials.length} Materials
            </span>
          </div>
          <div className="max-h-[550px] overflow-auto">
            <table className="w-full min-w-[900px] border-collapse text-center">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Material Code",
                    "Material Name",
                    "Category",
                    "Unit",
                    "Minimum Stock",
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
                {!materialsLoading &&
                  !materialsError &&
                  filteredMaterials.map((material) => (
                    <tr
                      key={material.code}
                      className="border-b border-[var(--border)]"
                    >
                      <td className="whitespace-nowrap px-4 py-3 text-[14px] text-[var(--dark)]">
                        {material.code}
                      </td>
                      <td className="px-4 py-3 text-[14px] font-medium text-[var(--dark)]">
                        {material.name}
                      </td>
                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {material.category}
                      </td>
                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {material.unit}
                      </td>
                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {material.minimumStock.toLocaleString("en-US", {
                          maximumFractionDigits: 3,
                        })}
                      </td>
                      <td className="px-4 py-3">
                        {canManage ? (
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              disabled={saving || catalogUnavailable}
                              onClick={() => openModal(material)}
                              className="flex items-center gap-1 rounded-md border border-[#C8D6E5] bg-[#F7FAFC] px-3 py-1.5 text-[13px] text-[#4D6482] disabled:opacity-50"
                            >
                              <Icon>edit</Icon>Edit
                            </button>
                            <button
                              type="button"
                              disabled={saving || !materialDeletionAvailable}
                              title={
                                !materialDeletionAvailable
                                  ? "Stock and history usage must be verified before deletion."
                                  : undefined
                              }
                              onClick={() => {
                                setPageError("");
                                setMessage("");
                                setDeleteTarget(material);
                              }}
                              className="flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-[13px] text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Icon>delete</Icon>Delete
                            </button>
                          </div>
                        ) : (
                          <span className="text-[13px] text-[var(--secondary)]">
                            View only
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                {(materialsLoading ||
                  materialsError ||
                  filteredMaterials.length === 0) && (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-10 text-[14px] text-[var(--secondary)]"
                    >
                      {materialsLoading
                        ? "Loading materials..."
                        : materialsError
                          ? "Materials are unavailable. Refresh to try again."
                          : materials.length === 0
                            ? "No materials yet. Add your first material to get started."
                            : "No matching materials found."}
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
            aria-labelledby="material-modal-title"
            className="max-h-[90dvh] w-full max-w-[480px] overflow-y-auto rounded-xl bg-white p-7 shadow-xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="material-modal-title"
                  className="text-[22px] font-semibold text-[var(--dark)]"
                >
                  {editingMaterial ? "Edit Material" : "Add Material"}
                </h2>
                <p className="mt-1 text-[14px] text-[var(--secondary)]">
                  {editingMaterial
                    ? "Update the material details."
                    : "Enter the details of the new material. All fields are required."}
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={closeModal}
                aria-label="Close popup"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--dark)] hover:bg-gray-100"
              >
                <Icon>close</Icon>
              </button>
            </div>
            <form onSubmit={save} className="mt-6" noValidate>
              <fieldset disabled={saving} className="space-y-4">
                <div>
                  <label
                    htmlFor="material-code"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Material Code <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="material-code"
                    name="code"
                    type="text"
                    value={formData.code}
                    onChange={change}
                    readOnly={Boolean(editingMaterial)}
                    maxLength={20}
                    autoComplete="off"
                    placeholder="e.g. M001"
                    className={`${inputClass("code")} ${editingMaterial ? "bg-gray-100" : "bg-white"}`}
                  />
                  {errors.code && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.code}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="material-name"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Material Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="material-name"
                    name="name"
                    type="text"
                    value={formData.name}
                    onChange={change}
                    maxLength={120}
                    placeholder="Enter material name"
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
                    htmlFor="material-category"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Category <span className="text-red-500">*</span>
                  </label>
                  <select
                    id="material-category"
                    name="categoryCode"
                    value={formData.categoryCode}
                    onChange={change}
                    className={`${inputClass("categoryCode")} bg-white`}
                  >
                    <option value="">Select Category</option>
                    {categories.map((category) => (
                      <option key={category.code} value={category.code}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                  {errors.categoryCode && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.categoryCode}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="material-unit"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Unit <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="material-unit"
                    name="unit"
                    type="text"
                    value={formData.unit}
                    readOnly
                    placeholder="Set by selected category"
                    className={`${inputClass("unit")} bg-gray-100`}
                  />
                  <p className="mt-1 text-[11px] text-[var(--secondary)]">
                    {editingMaterial
                      ? "The unit stays fixed after creation."
                      : "Uses the selected category's default unit."}
                  </p>
                  {errors.unit && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.unit}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="material-minimum"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Minimum Stock Level <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="material-minimum"
                    name="minimumStock"
                    type="number"
                    min="0.001"
                    max="999999999.999"
                    step="0.001"
                    value={formData.minimumStock}
                    onChange={change}
                    placeholder="Enter minimum stock level"
                    className={`${inputClass("minimumStock")} bg-white`}
                  />
                  {errors.minimumStock && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.minimumStock}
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
              <div className="mt-6 flex justify-end gap-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeModal}
                  className="h-[45px] rounded-lg border border-[var(--border)] bg-[#F7FAFC] px-5 text-[14px] text-[var(--dark)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || catalogUnavailable}
                  className="h-[45px] rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white hover:bg-[var(--primary-hover)] disabled:opacity-50"
                >
                  {saving
                    ? "Saving..."
                    : editingMaterial
                      ? "Update Material"
                      : "Save Material"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {deleteTarget && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 px-4">
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-material-title"
            className="w-full max-w-[440px] rounded-xl bg-white p-6 shadow-xl"
          >
            <h2
              id="delete-material-title"
              className="text-[21px] font-semibold text-[var(--dark)]"
            >
              Delete Material?
            </h2>
            <p className="mt-3 text-[14px] text-[var(--secondary)]">
              Delete {deleteTarget.code} — {deleteTarget.name}?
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
                  setDeleteTarget(null);
                  setPageError("");
                }}
                className="h-[43px] rounded-lg border border-[var(--border)] px-5 text-[13px] text-[var(--dark)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || !materialDeletionAvailable}
                onClick={confirmDelete}
                className="h-[43px] rounded-lg bg-red-600 px-5 text-[13px] font-medium text-white disabled:opacity-50"
              >
                {saving ? "Deleting..." : "Delete Material"}
              </button>
            </div>
          </section>
        </div>
      )}
    </Layout>
  );
}
