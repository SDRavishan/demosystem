import { useMemo, useState } from "react";
import { useInventory } from "../../context/InventoryContext";

function CategoryManagement({ Layout }) {
  const {
    categories,
    setCategories,
    materials,
    setMaterials,
  } = useInventory();

  const units = [
    "m",
    "pcs",
    "rolls",
    "kg",
    "litres",
  ];

  const [search, setSearch] = useState("");

  const [isModalOpen, setIsModalOpen] =
    useState(false);

  const [editingCategory, setEditingCategory] =
    useState(null);

  const [deleteCategory, setDeleteCategory] =
    useState(null);

  const [deleteError, setDeleteError] =
    useState("");

  const [formData, setFormData] = useState({
    code: "",
    name: "",
    defaultUnit: "",
    description: "",
  });

  const [errors, setErrors] = useState({});

  // SEARCH
  const filteredCategories = useMemo(() => {
    const searchText = search
      .trim()
      .toLowerCase();

    return categories.filter((category) => {
      return (
        category.code
          .toLowerCase()
          .includes(searchText) ||
        category.name
          .toLowerCase()
          .includes(searchText)
      );
    });
  }, [categories, search]);

  // ADD MODAL
  const openAddModal = () => {
    setEditingCategory(null);

    setFormData({
      code: "",
      name: "",
      defaultUnit: "",
      description: "",
    });

    setErrors({});
    setIsModalOpen(true);
  };

  // EDIT MODAL
  const openEditModal = (category) => {
    setEditingCategory(category);

    setFormData({
      code: category.code,
      name: category.name,
      defaultUnit:
        category.defaultUnit,
      description:
        category.description,
    });

    setErrors({});
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingCategory(null);
    setErrors({});
  };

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

  // VALIDATION
  const validateForm = () => {
    const newErrors = {};

    if (!formData.code.trim()) {
      newErrors.code =
        "Category code is required.";
    }

    if (!formData.name.trim()) {
      newErrors.name =
        "Category name is required.";
    }

    if (!formData.defaultUnit) {
      newErrors.defaultUnit =
        "Please select a default unit.";
    }

    // DUPLICATE CODE
    const duplicateCode =
      categories.some((category) => {
        const sameCode =
          category.code
            .trim()
            .toLowerCase() ===
          formData.code
            .trim()
            .toLowerCase();

        if (editingCategory) {
          return (
            sameCode &&
            category.code !==
              editingCategory.code
          );
        }

        return sameCode;
      });

    if (duplicateCode) {
      newErrors.code =
        "This category code already exists.";
    }

    // DUPLICATE NAME
    const duplicateName =
      categories.some((category) => {
        const sameName =
          category.name
            .trim()
            .toLowerCase() ===
          formData.name
            .trim()
            .toLowerCase();

        if (editingCategory) {
          return (
            sameName &&
            category.code !==
              editingCategory.code
          );
        }

        return sameName;
      });

    if (duplicateName) {
      newErrors.name =
        "This category already exists.";
    }

    setErrors(newErrors);

    return Object.keys(newErrors).length === 0;
  };

  // SAVE / UPDATE CATEGORY
  const handleSubmit = (e) => {
    e.preventDefault();

    if (!validateForm()) {
      return;
    }

    const categoryData = {
      code: formData.code
        .trim()
        .toUpperCase(),

      name: formData.name.trim(),

      defaultUnit:
        formData.defaultUnit,

      description:
        formData.description.trim(),
    };

    if (editingCategory) {
      const oldCategoryName =
        editingCategory.name;

      // UPDATE CATEGORY
      setCategories((previous) =>
        previous.map((category) =>
          category.code ===
          editingCategory.code
            ? categoryData
            : category
        )
      );

      // UPDATE MATERIALS USING THIS CATEGORY
      setMaterials((previous) =>
        previous.map((material) => {
          if (
            material.category ===
            oldCategoryName
          ) {
            return {
              ...material,
              category:
                categoryData.name,
              unit:
                categoryData.defaultUnit,
            };
          }

          return material;
        })
      );
    } else {
      setCategories((previous) => [
        ...previous,
        categoryData,
      ]);
    }

    closeModal();
  };

  // REQUEST DELETE
  const requestDelete = (category) => {
    setDeleteError("");

    const categoryIsUsed =
      materials.some(
        (material) =>
          material.category ===
          category.name
      );

    if (categoryIsUsed) {
      setDeleteError(
        `${category.name} cannot be deleted because one or more materials are using this category.`
      );
    }

    setDeleteCategory(category);
  };

  // CONFIRM DELETE
  const confirmDelete = () => {
    if (!deleteCategory) {
      return;
    }

    if (deleteError) {
      return;
    }

    setCategories((previous) =>
      previous.filter(
        (category) =>
          category.code !==
          deleteCategory.code
      )
    );

    setDeleteCategory(null);
  };

  return (
    <Layout>
      <div>

        {/* HEADER */}
        <h1 className="text-[34px] font-semibold text-[var(--dark)]">
          Category Management
        </h1>

        <p className="mt-1 text-[15px] text-[var(--secondary)]">
          Manage Material Categories.
        </p>

        {/* SEARCH + ADD */}
        <div className="mt-8 rounded-xl bg-white p-4 shadow-sm">

          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">

            {/* SEARCH */}
            <div className="flex h-[45px] w-full items-center gap-3 rounded-lg border border-[var(--border)] px-4 sm:max-w-[345px]">

              <span className="material-symbols-outlined text-[22px] text-[var(--secondary)]">
                search
              </span>

              <input
                type="text"
                value={search}
                onChange={(e) =>
                  setSearch(e.target.value)
                }
                placeholder="Search Category by code or name"
                className="w-full bg-transparent text-[14px] outline-none"
              />

            </div>

            <button
              onClick={openAddModal}
              className="flex h-[45px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-5 text-[14px] font-medium text-white transition hover:bg-[var(--primary-hover)]"
            >

              <span className="material-symbols-outlined text-[21px]">
                add
              </span>

              Add Category

            </button>

          </div>
        </div>

        {/* CATEGORY TABLE */}
        <div className="mt-4 rounded-xl bg-white p-3 shadow-sm">

          <h2 className="mb-3 text-[21px] font-semibold text-[var(--dark)]">
            Category List
          </h2>

          <div className="max-h-[550px] overflow-auto">

            <table className="w-full min-w-[900px] border-collapse text-center">

              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">

                <tr>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Category Code
                  </th>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Category Name
                  </th>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Default Unit
                  </th>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Description
                  </th>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Actions
                  </th>

                </tr>

              </thead>

              <tbody>

                {filteredCategories.length > 0 ? (

                  filteredCategories.map(
                    (category) => (

                      <tr
                        key={category.code}
                        className="border-b border-[var(--border)]"
                      >

                        <td className="px-4 py-3 text-[14px]">
                          {category.code}
                        </td>

                        <td className="px-4 py-3 text-[14px] font-medium">
                          {category.name}
                        </td>

                        <td className="px-4 py-3 text-[14px]">
                          {category.defaultUnit}
                        </td>

                        <td className="px-4 py-3 text-[14px]">
                          {category.description ||
                            "-"}
                        </td>

                        <td className="px-4 py-3">

                          <div className="flex justify-center gap-2">

                            <button
                              onClick={() =>
                                openEditModal(
                                  category
                                )
                              }
                              className="flex items-center gap-1 rounded-md border border-[#C8D6E5] bg-[#F7FAFC] px-3 py-1.5 text-[13px] text-[#4D6482]"
                            >

                              <span className="material-symbols-outlined text-[18px]">
                                edit
                              </span>

                              Edit

                            </button>

                            <button
                              onClick={() =>
                                requestDelete(
                                  category
                                )
                              }
                              className="flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-[13px] text-red-600"
                            >

                              <span className="material-symbols-outlined text-[18px]">
                                delete
                              </span>

                              Delete

                            </button>

                          </div>

                        </td>

                      </tr>

                    )
                  )

                ) : (

                  <tr>

                    <td
                      colSpan="5"
                      className="px-4 py-10 text-center text-[14px] text-[var(--secondary)]"
                    >
                      No categories found.
                    </td>

                  </tr>

                )}

              </tbody>

            </table>

          </div>

        </div>

      </div>

      {/* ADD / EDIT CATEGORY MODAL */}
      {isModalOpen && (

        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 px-4">

          <div className="max-h-[90vh] w-full max-w-[480px] overflow-y-auto rounded-xl bg-white p-7 shadow-xl">

            {/* MODAL HEADER */}
            <div className="flex items-start justify-between">

              <div>

                <h2 className="text-[22px] font-semibold">
                  {editingCategory
                    ? "Edit Category"
                    : "Add Category"}
                </h2>

                <p className="mt-1 text-[14px] text-[var(--secondary)]">
                  Enter the category details.
                </p>

              </div>

              <button
                type="button"
                onClick={closeModal}
                className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-gray-100"
              >

                <span className="material-symbols-outlined text-[25px]">
                  close
                </span>

              </button>

            </div>

            <form
              onSubmit={handleSubmit}
              className="mt-6"
            >

              {/* CATEGORY CODE */}
              <div className="mb-4">

                <label className="mb-2 block text-[15px] font-medium">

                  Category Code

                  <span className="text-red-500">
                    *
                  </span>

                </label>

                <input
                  type="text"
                  name="code"
                  value={formData.code}
                  onChange={handleChange}
                  placeholder="e.g. C001"
                  className={`h-[47px] w-full rounded-lg border px-4 text-[14px] outline-none ${
                    errors.code
                      ? "border-red-500"
                      : "border-[var(--border)]"
                  }`}
                />

                {errors.code && (

                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.code}
                  </p>

                )}

              </div>

              {/* CATEGORY NAME */}
              <div className="mb-4">

                <label className="mb-2 block text-[15px] font-medium">

                  Category Name

                  <span className="text-red-500">
                    *
                  </span>

                </label>

                <input
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  placeholder="e.g. Fabric"
                  className={`h-[47px] w-full rounded-lg border px-4 text-[14px] outline-none ${
                    errors.name
                      ? "border-red-500"
                      : "border-[var(--border)]"
                  }`}
                />

                {errors.name && (

                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.name}
                  </p>

                )}

              </div>

              {/* DEFAULT UNIT */}
              <div className="mb-4">

                <label className="mb-2 block text-[15px] font-medium">

                  Default Unit

                  <span className="text-red-500">
                    *
                  </span>

                </label>

                <select
                  name="defaultUnit"
                  value={
                    formData.defaultUnit
                  }
                  onChange={handleChange}
                  className={`h-[47px] w-full rounded-lg border bg-white px-4 text-[14px] outline-none ${
                    errors.defaultUnit
                      ? "border-red-500"
                      : "border-[var(--border)]"
                  }`}
                >

                  <option value="">
                    Select Unit
                  </option>

                  {units.map((unit) => (

                    <option
                      key={unit}
                      value={unit}
                    >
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

              {/* DESCRIPTION */}
              <div className="mb-6">

                <label className="mb-2 block text-[15px] font-medium">
                  Description
                </label>

                <textarea
                  name="description"
                  value={
                    formData.description
                  }
                  onChange={handleChange}
                  placeholder="Enter category description"
                  className="min-h-[120px] w-full resize-none rounded-lg border border-[var(--border)] px-4 py-3 text-[14px] outline-none"
                />

              </div>

              {/* BUTTONS */}
              <div className="flex justify-end gap-3">

                <button
                  type="button"
                  onClick={closeModal}
                  className="h-[45px] rounded-lg border border-[var(--border)] px-5 text-[14px]"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="h-[45px] rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white hover:bg-[var(--primary-hover)]"
                >
                  {editingCategory
                    ? "Update Category"
                    : "Save Category"}
                </button>

              </div>

            </form>

          </div>

        </div>

      )}

      {/* DELETE CATEGORY */}
      {deleteCategory && (

        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 px-4">

          <div className="w-full max-w-[430px] rounded-xl bg-white p-6 shadow-xl">

            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-100">

              <span className="material-symbols-outlined text-[28px] text-red-600">
                delete
              </span>

            </div>

            <h2 className="mt-4 text-[21px] font-semibold">
              Delete Category?
            </h2>

            {deleteError ? (

              <p className="mt-2 text-[14px] leading-6 text-red-600">
                {deleteError}
              </p>

            ) : (

              <p className="mt-2 text-[14px] leading-6 text-[var(--secondary)]">

                Are you sure you want to delete{" "}

                <span className="font-semibold text-[var(--dark)]">
                  {deleteCategory.name}
                </span>

                ?

              </p>

            )}

            <div className="mt-6 flex justify-end gap-3">

              <button
                type="button"
                onClick={() => {
                  setDeleteCategory(null);
                  setDeleteError("");
                }}
                className="h-[43px] rounded-lg border border-[var(--border)] px-5 text-[14px]"
              >
                {deleteError
                  ? "Close"
                  : "Cancel"}
              </button>

              {!deleteError && (

                <button
                  type="button"
                  onClick={confirmDelete}
                  className="h-[43px] rounded-lg bg-red-600 px-5 text-[14px] font-medium text-white hover:bg-red-700"
                >
                  Delete
                </button>

              )}

            </div>

          </div>

        </div>

      )}

    </Layout>
  );
}

export default CategoryManagement;