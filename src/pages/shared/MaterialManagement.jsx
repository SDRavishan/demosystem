import { useMemo, useState } from "react";
import { useInventory } from "../../context/InventoryContext";

function MaterialManagement({ Layout }) {
  const {
    categories,
    materials,
    setMaterials,
  } = useInventory();

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] =
    useState("All Categories");

  const [unitFilter, setUnitFilter] =
    useState("All Units");

  const [isModalOpen, setIsModalOpen] =
    useState(false);

  const [editingMaterial, setEditingMaterial] =
    useState(null);

  const [deleteMaterial, setDeleteMaterial] =
    useState(null);

  const [formData, setFormData] = useState({
    code: "",
    name: "",
    category: "",
    unit: "",
    minimumStock: "",
  });

  const [errors, setErrors] = useState({});

  // GET UNIQUE UNITS FROM CATEGORIES
  const units = useMemo(() => {
    return [
      ...new Set(
        categories.map(
          (category) => category.defaultUnit
        )
      ),
    ];
  }, [categories]);

  // FILTER MATERIALS
  const filteredMaterials = useMemo(() => {
    return materials.filter((material) => {
      const searchText = search
        .trim()
        .toLowerCase();

      const matchesSearch =
        material.code
          .toLowerCase()
          .includes(searchText) ||
        material.name
          .toLowerCase()
          .includes(searchText);

      const matchesCategory =
        categoryFilter === "All Categories" ||
        material.category === categoryFilter;

      const matchesUnit =
        unitFilter === "All Units" ||
        material.unit === unitFilter;

      return (
        matchesSearch &&
        matchesCategory &&
        matchesUnit
      );
    });
  }, [
    materials,
    search,
    categoryFilter,
    unitFilter,
  ]);

  // OPEN ADD MATERIAL MODAL
  const openAddModal = () => {
    setEditingMaterial(null);

    setFormData({
      code: "",
      name: "",
      category: "",
      unit: "",
      minimumStock: "",
    });

    setErrors({});
    setIsModalOpen(true);
  };

  // OPEN EDIT MATERIAL MODAL
  const openEditModal = (material) => {
    setEditingMaterial(material);

    setFormData({
      code: material.code,
      name: material.name,
      category: material.category,
      unit: material.unit,
      minimumStock: material.minimumStock,
    });

    setErrors({});
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingMaterial(null);
    setErrors({});
  };

  // HANDLE FORM INPUTS
  const handleChange = (e) => {
    const { name, value } = e.target;

    // CATEGORY CHANGED
    if (name === "category") {
      const selectedCategory =
        categories.find(
          (category) =>
            category.name === value
        );

      setFormData((previous) => ({
        ...previous,
        category: value,
        unit:
          selectedCategory?.defaultUnit ||
          "",
      }));

      setErrors((previous) => ({
        ...previous,
        category: "",
        unit: "",
      }));

      return;
    }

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
        "Material code is required.";
    }

    if (!formData.name.trim()) {
      newErrors.name =
        "Material name is required.";
    }

    if (!formData.category) {
      newErrors.category =
        "Please select a category.";
    }

    if (!formData.unit) {
      newErrors.unit =
        "Unit is required.";
    }

    if (!formData.minimumStock) {
      newErrors.minimumStock =
        "Minimum stock level is required.";
    } else if (
      Number(formData.minimumStock) <= 0
    ) {
      newErrors.minimumStock =
        "Minimum stock must be greater than 0.";
    }

    // DUPLICATE MATERIAL CODE CHECK
    const duplicateCode =
      materials.some((material) => {
        const sameCode =
          material.code
            .trim()
            .toLowerCase() ===
          formData.code
            .trim()
            .toLowerCase();

        if (editingMaterial) {
          return (
            sameCode &&
            material.code !==
              editingMaterial.code
          );
        }

        return sameCode;
      });

    if (duplicateCode) {
      newErrors.code =
        "This material code already exists.";
    }

    setErrors(newErrors);

    return Object.keys(newErrors).length === 0;
  };

  // SAVE / UPDATE MATERIAL
  const handleSubmit = (e) => {
    e.preventDefault();

    if (!validateForm()) {
      return;
    }

    const materialData = {
      code: formData.code
        .trim()
        .toUpperCase(),

      name: formData.name.trim(),

      category: formData.category,

      unit: formData.unit,

      minimumStock: Number(
        formData.minimumStock
      ),
    };

    if (editingMaterial) {
      setMaterials((previous) =>
        previous.map((material) =>
          material.code ===
          editingMaterial.code
            ? materialData
            : material
        )
      );
    } else {
      setMaterials((previous) => [
        ...previous,
        materialData,
      ]);
    }

    closeModal();
  };

  // DELETE MATERIAL
  const confirmDelete = () => {
    if (!deleteMaterial) {
      return;
    }

    setMaterials((previous) =>
      previous.filter(
        (material) =>
          material.code !==
          deleteMaterial.code
      )
    );

    setDeleteMaterial(null);
  };

  return (
    <Layout>
      <div>
        {/* PAGE HEADER */}
        <h1 className="text-[34px] font-semibold text-[var(--dark)]">
          Material Management
        </h1>

        <p className="mt-1 text-[15px] text-[var(--secondary)]">
          Add, view and manage material details.
        </p>

        {/* SEARCH / FILTER AREA */}
        <div className="mt-8 rounded-xl bg-white p-4 shadow-sm">

          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">

            {/* SEARCH */}
            <div className="flex h-[45px] w-full items-center gap-3 rounded-lg border border-[var(--border)] px-4 xl:max-w-[345px]">

              <span className="material-symbols-outlined text-[22px] text-[var(--secondary)]">
                search
              </span>

              <input
                type="text"
                value={search}
                onChange={(e) =>
                  setSearch(e.target.value)
                }
                placeholder="Search Materials by code or name"
                className="w-full bg-transparent text-[14px] text-[var(--dark)] outline-none placeholder:text-[var(--secondary)]"
              />

            </div>

            {/* FILTERS */}
            <div className="flex flex-col gap-3 sm:flex-row">

              <select
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(
                    e.target.value
                  )
                }
                className="h-[45px] min-w-[185px] rounded-lg border border-[var(--border)] bg-white px-4 text-[14px] outline-none"
              >
                <option>
                  All Categories
                </option>

                {categories.map(
                  (category) => (
                    <option
                      key={category.code}
                      value={category.name}
                    >
                      {category.name}
                    </option>
                  )
                )}
              </select>

              <select
                value={unitFilter}
                onChange={(e) =>
                  setUnitFilter(
                    e.target.value
                  )
                }
                className="h-[45px] min-w-[185px] rounded-lg border border-[var(--border)] bg-white px-4 text-[14px] outline-none"
              >
                <option>
                  All Units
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

              <button
                onClick={openAddModal}
                className="flex h-[45px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-5 text-[14px] font-medium text-white transition hover:bg-[var(--primary-hover)]"
              >
                <span className="material-symbols-outlined text-[21px]">
                  add
                </span>

                Add Material
              </button>

            </div>
          </div>
        </div>

        {/* MATERIAL TABLE */}
        <div className="mt-4 rounded-xl bg-white p-3 shadow-sm">

          <h2 className="mb-3 text-[21px] font-semibold text-[var(--dark)]">
            Material List
          </h2>

          <div className="max-h-[550px] overflow-auto">

            <table className="w-full min-w-[850px] border-collapse text-center">

              <thead className="sticky top-0 z-10 bg-[#F4F6FA]">

                <tr>
                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Material Code
                  </th>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Material Name
                  </th>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Category
                  </th>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Unit
                  </th>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Minimum Stock
                  </th>

                  <th className="px-4 py-3 text-[14px] font-semibold">
                    Actions
                  </th>
                </tr>

              </thead>

              <tbody>

                {filteredMaterials.length > 0 ? (
                  filteredMaterials.map(
                    (material) => (

                      <tr
                        key={material.code}
                        className="border-b border-[var(--border)]"
                      >

                        <td className="px-4 py-3 text-[14px]">
                          {material.code}
                        </td>

                        <td className="px-4 py-3 text-[14px] font-medium">
                          {material.name}
                        </td>

                        <td className="px-4 py-3 text-[14px]">
                          {material.category}
                        </td>

                        <td className="px-4 py-3 text-[14px]">
                          {material.unit}
                        </td>

                        <td className="px-4 py-3 text-[14px]">
                          {material.minimumStock}
                        </td>

                        <td className="px-4 py-3">

                          <div className="flex items-center justify-center gap-2">

                            {/* EDIT */}
                            <button
                              onClick={() =>
                                openEditModal(
                                  material
                                )
                              }
                              className="flex items-center gap-1 rounded-md border border-[#C8D6E5] bg-[#F7FAFC] px-3 py-1.5 text-[13px] font-medium text-[#4D6482] transition hover:bg-[#EDF3F8]"
                            >
                              <span className="material-symbols-outlined text-[18px]">
                                edit
                              </span>

                              Edit
                            </button>

                            {/* DELETE */}
                            <button
                              onClick={() =>
                                setDeleteMaterial(
                                  material
                                )
                              }
                              className="flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-[13px] font-medium text-red-600 transition hover:bg-red-100"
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
                      colSpan="6"
                      className="px-4 py-10 text-center text-[14px] text-[var(--secondary)]"
                    >
                      No materials found.
                    </td>

                  </tr>
                )}

              </tbody>

            </table>
          </div>
        </div>
      </div>

      {/* ADD / EDIT MATERIAL MODAL */}
      {isModalOpen && (

        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 px-4">

          <div className="max-h-[90vh] w-full max-w-[480px] overflow-y-auto rounded-xl bg-white p-7 shadow-xl">

            {/* HEADER */}
            <div className="flex items-start justify-between">

              <div>

                <h2 className="text-[22px] font-semibold text-[var(--dark)]">
                  {editingMaterial
                    ? "Edit Material"
                    : "Add Material"}
                </h2>

                <p className="mt-1 text-[14px] text-[var(--secondary)]">
                  {editingMaterial
                    ? "Update the material details."
                    : "Enter the details of the new material. All fields are required."}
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

              {/* MATERIAL CODE */}
              <div className="mb-4">

                <label className="mb-2 block text-[15px] font-medium">
                  Material Code
                  <span className="text-red-500">
                    *
                  </span>
                </label>

                <input
                  type="text"
                  name="code"
                  value={formData.code}
                  onChange={handleChange}
                  placeholder="e.g. M001"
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

              {/* MATERIAL NAME */}
              <div className="mb-4">

                <label className="mb-2 block text-[15px] font-medium">
                  Material Name
                  <span className="text-red-500">
                    *
                  </span>
                </label>

                <input
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  placeholder="e.g. Cotton Fabric"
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

              {/* CATEGORY */}
              <div className="mb-4">

                <label className="mb-2 block text-[15px] font-medium">
                  Material Category
                  <span className="text-red-500">
                    *
                  </span>
                </label>

                <select
                  name="category"
                  value={formData.category}
                  onChange={handleChange}
                  className={`h-[47px] w-full rounded-lg border bg-white px-4 text-[14px] outline-none ${
                    errors.category
                      ? "border-red-500"
                      : "border-[var(--border)]"
                  }`}
                >

                  <option value="">
                    Select Category
                  </option>

                  {categories.map(
                    (category) => (
                      <option
                        key={category.code}
                        value={category.name}
                      >
                        {category.name}
                      </option>
                    )
                  )}

                </select>

                {errors.category && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.category}
                  </p>
                )}

              </div>

              {/* AUTO UNIT */}
              <div className="mb-4">

                <label className="mb-2 block text-[15px] font-medium">
                  Unit
                  <span className="text-red-500">
                    *
                  </span>
                </label>

                <input
                  type="text"
                  value={formData.unit}
                  readOnly
                  placeholder="Select a category first"
                  className="
                    h-[47px]
                    w-full
                    cursor-not-allowed
                    rounded-lg
                    border
                    border-[var(--border)]
                    bg-[#F4F6FA]
                    px-4
                    text-[14px]
                    outline-none
                  "
                />

                {!formData.category && (
                  <p className="mt-1 text-[12px] text-[var(--secondary)]">
                    Unit will be selected automatically based on the category.
                  </p>
                )}

                {errors.unit && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.unit}
                  </p>
                )}

              </div>

              {/* MINIMUM STOCK */}
              <div className="mb-6">

                <label className="mb-2 block text-[15px] font-medium">
                  Minimum Stock
                  <span className="text-red-500">
                    *
                  </span>
                </label>

                <input
                  type="number"
                  min="1"
                  name="minimumStock"
                  value={formData.minimumStock}
                  onChange={handleChange}
                  placeholder="e.g. 150"
                  className={`h-[47px] w-full rounded-lg border px-4 text-[14px] outline-none ${
                    errors.minimumStock
                      ? "border-red-500"
                      : "border-[var(--border)]"
                  }`}
                />

                {errors.minimumStock && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.minimumStock}
                  </p>
                )}

              </div>

              {/* BUTTONS */}
              <div className="flex justify-end gap-3">

                <button
                  type="button"
                  onClick={closeModal}
                  className="h-[45px] rounded-lg border border-[var(--border)] bg-[#F7FAFC] px-5 text-[14px] font-medium"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="h-[45px] rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white transition hover:bg-[var(--primary-hover)]"
                >
                  {editingMaterial
                    ? "Update Material"
                    : "Save Material"}
                </button>

              </div>

            </form>

          </div>
        </div>

      )}

      {/* DELETE MATERIAL CONFIRMATION */}
      {deleteMaterial && (

        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 px-4">

          <div className="w-full max-w-[420px] rounded-xl bg-white p-6 shadow-xl">

            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-100">

              <span className="material-symbols-outlined text-[28px] text-red-600">
                delete
              </span>

            </div>

            <h2 className="mt-4 text-[21px] font-semibold">
              Delete Material?
            </h2>

            <p className="mt-2 text-[14px] leading-6 text-[var(--secondary)]">
              Are you sure you want to delete{" "}

              <span className="font-semibold text-[var(--dark)]">
                {deleteMaterial.name}
              </span>

              ?
            </p>

            <div className="mt-6 flex justify-end gap-3">

              <button
                type="button"
                onClick={() =>
                  setDeleteMaterial(null)
                }
                className="h-[43px] rounded-lg border border-[var(--border)] px-5 text-[14px]"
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

    </Layout>
  );
}

export default MaterialManagement;