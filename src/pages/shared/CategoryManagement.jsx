import { useMemo, useRef, useState } from "react";
import { useInventory } from "../../context/InventoryContext";
import { useUsers } from "../../context/UserContext";

const EMPTY = { code: "", name: "", defaultUnit: "", description: "" };
function Icon({ children }) {
  return (
    <span aria-hidden="true" className="material-symbols-outlined text-[19px]">
      {children}
    </span>
  );
}

export default function CategoryManagement({ Layout }) {
  const {
    categories,
    categoryUnits,
    categoriesLoading,
    categoriesError,
    categoryDeletionAvailable,
    refreshCategories,
    addCategory,
    updateCategory,
    deleteCategory,
  } = useInventory();
  const { loggedUser } = useUsers();
  const canManage = ["ADMIN", "STORE_MANAGER"].includes(loggedUser?.role);
  const [search, setSearch] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [formData, setFormData] = useState({ ...EMPTY });
  const [errors, setErrors] = useState({});
  const [pageError, setPageError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const filteredCategories = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return categories.filter((category) =>
      [category.code, category.name].some((value) =>
        value.toLowerCase().includes(keyword),
      ),
    );
  }, [categories, search]);

  function openModal(category = null) {
    if (!canManage || busy.current) return;
    setEditingCategory(category);
    setFormData(
      category
        ? {
            code: category.code,
            name: category.name,
            defaultUnit: category.defaultUnit,
            description: category.description || "",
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
    setEditingCategory(null);
    setErrors({});
  }
  function change(event) {
    const { name, value } = event.target;
    setFormData((old) => ({ ...old, [name]: value }));
    setErrors((old) => ({ ...old, [name]: "", general: "" }));
  }
  async function save(event) {
    event.preventDefault();
    if (busy.current || !canManage) return;
    const form = {
      code: formData.code.trim().toUpperCase(),
      name: formData.name.trim(),
      defaultUnit: formData.defaultUnit,
      description: formData.description.trim(),
    };
    const next = {};
    if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(form.code))
      next.code = "Use 1–20 letters, numbers, hyphens or underscores.";
    if (!form.name || form.name.length > 120)
      next.name = "Enter a category name up to 120 characters.";
    if (!categoryUnits.includes(form.defaultUnit))
      next.defaultUnit = "Select a default unit.";
    if (form.description.length > 500)
      next.description = "Use up to 500 characters.";
    if (
      categories.some(
        (category) =>
          category.code.toUpperCase() === form.code &&
          category.code !== editingCategory?.code,
      )
    )
      next.code = "This category code already exists.";
    if (
      categories.some(
        (category) =>
          category.name.trim().toLowerCase() === form.name.toLowerCase() &&
          category.code !== editingCategory?.code,
      )
    )
      next.name = "This category name already exists.";
    setErrors(next);
    if (Object.keys(next).length) return;
    busy.current = true;
    setSaving(true);
    try {
      const category = editingCategory
        ? await updateCategory(editingCategory.code, {
            ...form,
            version: editingCategory.version,
          })
        : await addCategory(form);
      setIsModalOpen(false);
      setEditingCategory(null);
      setPageError("");
      setMessage(
        `${category.code} ${editingCategory ? "updated" : "added"} successfully.`,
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
      await deleteCategory(deleteTarget.code, deleteTarget.version);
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
          Category Management
        </h1>
        <p className="mt-1 text-[15px] text-[var(--secondary)]">
          Manage material categories.
        </p>
        {(categoriesError || pageError) && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-red-50 p-4 text-[13px] text-red-700"
          >
            <span>{categoriesError || pageError}</span>
            <button
              type="button"
              disabled={saving || categoriesLoading}
              onClick={() => {
                setPageError("");
                refreshCategories();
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
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex h-[45px] w-full items-center gap-3 rounded-lg border border-[var(--border)] px-4 sm:max-w-[345px]">
              <Icon>search</Icon>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Search category by code or name"
                placeholder="Search category by code or name"
                className="w-full bg-transparent text-[14px] text-[var(--dark)] outline-none placeholder:text-[var(--secondary)]"
              />
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={saving || categoriesLoading}
                onClick={() => refreshCategories()}
                className="flex h-[45px] items-center justify-center gap-2 rounded-lg border border-[#C8D6E5] bg-[#EAF2FE] px-4 text-[13px] font-medium text-[#315B91] disabled:opacity-50"
              >
                <Icon>refresh</Icon>Refresh
              </button>
              {canManage && (
                <button
                  type="button"
                  disabled={
                    saving || categoriesLoading || Boolean(categoriesError)
                  }
                  onClick={() => openModal()}
                  className="flex h-[45px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-5 text-[14px] font-medium text-white hover:bg-[var(--primary-hover)] disabled:opacity-50"
                >
                  <Icon>add</Icon>Add Category
                </button>
              )}
            </div>
          </div>
        </div>
        <section className="mt-4 rounded-xl bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[21px] font-semibold text-[var(--dark)]">
              Category List
            </h2>
            <span className="rounded-full bg-[#EAF2FE] px-3 py-1 text-[12px] text-[#315B91]">
              {filteredCategories.length} Categories
            </span>
          </div>
          <div className="max-h-[550px] overflow-auto">
            <table className="w-full min-w-[900px] border-collapse text-center">
              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
                <tr>
                  {[
                    "Category Code",
                    "Category Name",
                    "Default Unit",
                    "Description",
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
                {!categoriesLoading &&
                  !categoriesError &&
                  filteredCategories.map((category) => (
                    <tr
                      key={category.code}
                      className="border-b border-[var(--border)]"
                    >
                      <td className="whitespace-nowrap px-4 py-3 text-[14px] text-[var(--dark)]">
                        {category.code}
                      </td>
                      <td className="px-4 py-3 text-[14px] font-medium text-[var(--dark)]">
                        {category.name}
                      </td>
                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {category.defaultUnit}
                      </td>
                      <td className="max-w-[350px] break-words px-4 py-3 text-[13px] text-[var(--dark)]">
                        {category.description || "—"}
                      </td>
                      <td className="px-4 py-3">
                        {canManage ? (
                          <div className="flex justify-center gap-2">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => openModal(category)}
                              className="flex items-center gap-1 rounded-md border border-[#C8D6E5] bg-[#F7FAFC] px-3 py-1.5 text-[13px] text-[#4D6482] disabled:opacity-50"
                            >
                              <Icon>edit</Icon>Edit
                            </button>
                            <button
                              type="button"
                              disabled={saving || !categoryDeletionAvailable}
                              title={
                                !categoryDeletionAvailable
                                  ? "Material usage must be verified before deletion."
                                  : undefined
                              }
                              onClick={() => {
                                setPageError("");
                                setMessage("");
                                setDeleteTarget(category);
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
                {(categoriesLoading ||
                  categoriesError ||
                  filteredCategories.length === 0) && (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-10 text-center text-[14px] text-[var(--secondary)]"
                    >
                      {categoriesLoading
                        ? "Loading categories..."
                        : categoriesError
                          ? "Categories are unavailable. Refresh to try again."
                          : categories.length === 0
                            ? "No categories yet. Add your first category to get started."
                            : "No matching categories found."}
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
            aria-labelledby="category-modal-title"
            className="max-h-[90dvh] w-full max-w-[480px] overflow-y-auto rounded-xl bg-white p-7 shadow-xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="category-modal-title"
                  className="text-[22px] font-semibold text-[var(--dark)]"
                >
                  {editingCategory ? "Edit Category" : "Add Category"}
                </h2>
                <p className="mt-1 text-[14px] text-[var(--secondary)]">
                  Enter the category details.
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
                    htmlFor="category-code"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Category Code <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="category-code"
                    type="text"
                    name="code"
                    value={formData.code}
                    onChange={change}
                    readOnly={Boolean(editingCategory)}
                    maxLength={20}
                    autoComplete="off"
                    placeholder="e.g. C001"
                    className={`${inputClass("code")} ${editingCategory ? "bg-gray-100" : "bg-white"}`}
                  />
                  {errors.code && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.code}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="category-name"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Category Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="category-name"
                    type="text"
                    name="name"
                    value={formData.name}
                    onChange={change}
                    maxLength={120}
                    placeholder="Enter category name"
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
                    htmlFor="category-unit"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Default Unit <span className="text-red-500">*</span>
                  </label>
                  <select
                    id="category-unit"
                    name="defaultUnit"
                    value={formData.defaultUnit}
                    onChange={change}
                    className={`${inputClass("defaultUnit")} bg-white`}
                  >
                    <option value="">Select Unit</option>
                    {categoryUnits.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                  {errors.defaultUnit && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.defaultUnit}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="category-description"
                    className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                  >
                    Description
                  </label>
                  <textarea
                    id="category-description"
                    name="description"
                    rows={3}
                    maxLength={500}
                    value={formData.description}
                    onChange={change}
                    placeholder="Enter category description"
                    className={`w-full resize-y rounded-lg border bg-white px-4 py-3 text-[14px] text-[var(--dark)] outline-none focus:border-[var(--primary)] ${errors.description ? "border-red-500" : "border-[var(--border)]"}`}
                  />
                  <p className="mt-1 text-right text-[11px] text-[var(--secondary)]">
                    {formData.description.length}/500
                  </p>
                  {errors.description && (
                    <p className="mt-1 text-[12px] text-red-500">
                      {errors.description}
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
                  disabled={saving}
                  className="h-[45px] rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white hover:bg-[var(--primary-hover)] disabled:opacity-50"
                >
                  {saving
                    ? "Saving..."
                    : editingCategory
                      ? "Update Category"
                      : "Save Category"}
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
            aria-labelledby="delete-category-title"
            className="w-full max-w-[440px] rounded-xl bg-white p-6 shadow-xl"
          >
            <h2
              id="delete-category-title"
              className="text-[21px] font-semibold text-[var(--dark)]"
            >
              Delete Category?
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
                disabled={saving || !categoryDeletionAvailable}
                onClick={confirmDelete}
                className="h-[43px] rounded-lg bg-red-600 px-5 text-[13px] font-medium text-white disabled:opacity-50"
              >
                {saving ? "Deleting..." : "Delete Category"}
              </button>
            </div>
          </section>
        </div>
      )}
    </Layout>
  );
}
