
import { useMemo, useState } from "react";
import AdminLayout from "../../layouts/AdminLayout";
import { useUsers } from "../../context/UserContext";
import { useInventory } from "../../context/InventoryContext";

const roles = [
  { value: "ADMIN", label: "Admin" },
  { value: "STORE_MANAGER", label: "Store Manager" },
  { value: "PRODUCTION_MANAGER", label: "Production Manager" },
];

const emptyForm = {
  fullName: "",
  contactNumber: "",
  role: "",
  assignedLocation: "",
  username: "",
  password: "",
  confirmPassword: "",
};

function UserManagement() {
  const {
    users,
    addUser,
    updateUser,
    deleteUser,
    loggedUser,
  } = useUsers();

  const { locations } = useInventory();

  const [search, setSearch] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});

  // Search users
  const filteredUsers = useMemo(() => {
    const keyword = search.trim().toLowerCase();

    return users.filter((user) =>
      [
        user.id,
        user.fullName,
        user.username,
        user.role,
        user.assignedLocation ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(keyword)
    );
  }, [users, search]);

  const openAddModal = () => {
    setEditingUser(null);
    setForm({ ...emptyForm });
    setErrors({});
    setIsModalOpen(true);
  };

  const openEditModal = (user) => {
    setEditingUser(user);

    setForm({
      fullName: user.fullName,
      contactNumber: user.contactNumber,
      role: user.role,
      assignedLocation: user.assignedLocation ?? "",
      username: user.username,
      password: "",
      confirmPassword: "",
    });

    setErrors({});
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingUser(null);
    setErrors({});
  };

  const handleChange = (e) => {
    const { name, value } = e.target;

    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));

    setErrors((previous) => ({
      ...previous,
      [name]: "",
    }));
  };

  // Validate form
  const validateForm = () => {
    const newErrors = {};

    if (!form.fullName.trim()) {
      newErrors.fullName = "Full name is required.";
    }

    if (!/^0\d{9}$/.test(form.contactNumber.replace(/\s/g, ""))) {
      newErrors.contactNumber =
        "Enter a valid 10-digit contact number.";
    }

    if (!form.role) {
      newErrors.role = "Please select a role.";
    }

    if (!form.assignedLocation) {
      newErrors.assignedLocation =
        "Please assign a storage location.";
    } else if (
      !locations.some(
        (location) => location.code === form.assignedLocation
      )
    ) {
      newErrors.assignedLocation =
        "Selected storage location is not available.";
    }

    if (!form.username.trim()) {
      newErrors.username = "Username is required.";
    }

    const duplicateUsername = users.some(
      (user) =>
        user.username.toLowerCase() ===
          form.username.trim().toLowerCase() &&
        user.id !== editingUser?.id
    );

    if (duplicateUsername) {
      newErrors.username = "This username already exists.";
    }

    if (!editingUser && !form.password) {
      newErrors.password = "Password is required.";
    }

    if (form.password && form.password.length < 6) {
      newErrors.password =
        "Password must contain at least 6 characters.";
    }

    if (
      (!editingUser || form.password) &&
      form.password !== form.confirmPassword
    ) {
      newErrors.confirmPassword =
        "Passwords do not match.";
    }

    setErrors(newErrors);

    return Object.keys(newErrors).length === 0;
  };

  // Save user
  const handleSubmit = (e) => {
    e.preventDefault();

    if (!validateForm()) return;

    const userData = {
      id: editingUser?.id ?? `U${String(
        Math.max(
          0,
          ...users.map(
            (user) => Number(user.id.replace(/\D/g, "")) || 0
          )
        ) + 1
      ).padStart(3, "0")}`,
      fullName: form.fullName.trim(),
      contactNumber: form.contactNumber.replace(/\s/g, ""),
      role: form.role,
      assignedLocation: form.assignedLocation,
      username: form.username.trim(),
      password: form.password
        ? form.password
        : editingUser?.password,
    };

    if (editingUser) {
      updateUser(userData);
    } else {
      addUser(userData);
    }

    closeModal();
  };

  const handleDelete = () => {
    if (!deleteTarget) return;

    if (deleteTarget.id === loggedUser?.id) {
      setDeleteTarget(null);
      return;
    }

    deleteUser(deleteTarget.id);
    setDeleteTarget(null);
  };

  const inputClass = (field) =>
    `h-[46px] w-full rounded-lg border bg-white px-4 text-[14px]
    text-[var(--dark)] outline-none
    placeholder:text-[var(--secondary)]
    focus:border-[var(--primary)]
    ${
      errors[field]
        ? "border-red-500"
        : "border-[var(--border)]"
    }`;

  return (
    <AdminLayout>
      {/* HEADER */}
      <div>
        <h1 className="text-[34px] font-semibold text-[var(--dark)]">
          User Management
        </h1>

        <p className="mt-1 text-[15px] text-[var(--secondary)]">
          Add and manage system users and their assigned locations.
        </p>
      </div>

      {/* SEARCH AND ADD */}
      <div className="mt-7 flex flex-col gap-4 rounded-xl bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex h-[45px] w-full items-center gap-3 rounded-lg border border-[var(--border)] px-4 sm:max-w-[360px]">
          <span className="material-symbols-outlined text-[22px] text-[var(--secondary)]">
            search
          </span>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search users"
            className="w-full bg-transparent text-[14px] text-[var(--dark)] outline-none"
          />
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="flex h-[45px] items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white hover:bg-[var(--primary-hover)]"
        >
          <span className="material-symbols-outlined text-[21px]">
            add
          </span>
          Add User
        </button>
      </div>

      {/* USERS TABLE */}
      <div className="mt-4 min-h-[420px] rounded-xl bg-white p-4 shadow-sm">
        <h2 className="mb-4 text-[21px] font-semibold text-[var(--dark)]">
          User List
        </h2>

        <div className="max-h-[550px] overflow-auto">
          <table className="w-full min-w-[1100px] border-collapse text-center">
            <thead className="sticky top-0 z-10 bg-[#F4F6FA]">
              <tr>
                {[
                  "User ID",
                  "Full Name",
                  "Contact No.",
                  "Role",
                  "Assigned Location",
                  "Username",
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
              {filteredUsers.length > 0 ? (
                filteredUsers.map((user) => {
                  const roleLabel =
                    roles.find((role) => role.value === user.role)
                      ?.label ?? user.role;

                  const location = locations.find(
                    (item) => item.code === user.assignedLocation
                  );

                  return (
                    <tr
                      key={user.id}
                      className="border-b border-[var(--border)]"
                    >
                      <td className="px-4 py-3 text-[14px] font-medium text-[var(--dark)]">
                        {user.id}
                      </td>

                      <td className="px-4 py-3 text-[14px] font-medium text-[var(--dark)]">
                        {user.fullName}
                      </td>

                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {user.contactNumber}
                      </td>

                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {roleLabel}
                      </td>

                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {location
                          ? `${location.code} - ${location.name}`
                          : user.assignedLocation || "-"}
                      </td>

                      <td className="px-4 py-3 text-[14px] text-[var(--dark)]">
                        {user.username}
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(user)}
                            className="rounded-md border border-[#C8D6E5] bg-[#F7FAFC] px-3 py-1.5 text-[13px] font-medium text-[#4D6482] hover:bg-[#EDF3F8]"
                          >
                            Edit
                          </button>

                          <button
                            type="button"
                            onClick={() => setDeleteTarget(user)}
                            disabled={loggedUser?.id === user.id}
                            className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-[13px] font-medium text-red-600 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-[14px] text-[var(--secondary)]"
                  >
                    No users found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ADD / EDIT USER MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 px-4 py-5">
          <div className="max-h-[92vh] w-full max-w-[550px] overflow-y-auto rounded-xl bg-white p-6 shadow-xl sm:p-7">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-[23px] font-semibold text-[var(--dark)]">
                  {editingUser ? "Edit User" : "Add User"}
                </h2>

                <p className="mt-1 text-[14px] text-[var(--secondary)]">
                  Enter user details and assign a storage location.
                </p>
              </div>

              <button
                type="button"
                onClick={closeModal}
                className="text-[var(--secondary)]"
              >
                <span className="material-symbols-outlined">
                  close
                </span>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-6">
              {/* FULL NAME */}
              <div className="mb-4">
                <label className="mb-2 block text-[14px] font-medium text-[var(--dark)]">
                  Full Name *
                </label>

                <input
                  name="fullName"
                  value={form.fullName}
                  onChange={handleChange}
                  placeholder="Enter full name"
                  className={inputClass("fullName")}
                />

                {errors.fullName && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.fullName}
                  </p>
                )}
              </div>

              {/* CONTACT NUMBER */}
              <div className="mb-4">
                <label className="mb-2 block text-[14px] font-medium text-[var(--dark)]">
                  Contact Number *
                </label>

                <input
                  name="contactNumber"
                  type="tel"
                  value={form.contactNumber}
                  onChange={handleChange}
                  placeholder="Enter contact number"
                  className={inputClass("contactNumber")}
                />

                {errors.contactNumber && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.contactNumber}
                  </p>
                )}
              </div>

              {/* ROLE */}
              <div className="mb-4">
                <label className="mb-2 block text-[14px] font-medium text-[var(--dark)]">
                  Role *
                </label>

                <select
                  name="role"
                  value={form.role}
                  onChange={handleChange}
                  className={inputClass("role")}
                >
                  <option value="">Select Role</option>

                  {roles.map((role) => (
                    <option key={role.value} value={role.value}>
                      {role.label}
                    </option>
                  ))}
                </select>

                {errors.role && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.role}
                  </p>
                )}
              </div>

              {/* ASSIGNED LOCATION */}
              <div className="mb-4">
                <label className="mb-2 block text-[14px] font-medium text-[var(--dark)]">
                  Assign Storage Location *
                </label>

                <select
                  name="assignedLocation"
                  value={form.assignedLocation}
                  onChange={handleChange}
                  className={inputClass("assignedLocation")}
                >
                  <option value="">Select Storage Location</option>

                  {locations.map((location) => (
                    <option
                      key={location.code}
                      value={location.code}
                    >
                      {location.code} - {location.name}
                    </option>
                  ))}
                </select>

                {errors.assignedLocation && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.assignedLocation}
                  </p>
                )}
              </div>

              {/* USERNAME */}
              <div className="mb-4">
                <label className="mb-2 block text-[14px] font-medium text-[var(--dark)]">
                  Username *
                </label>

                <input
                  name="username"
                  value={form.username}
                  onChange={handleChange}
                  placeholder="Enter username"
                  className={inputClass("username")}
                />

                {errors.username && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.username}
                  </p>
                )}
              </div>

              {/* PASSWORD */}
              <div className="mb-4">
                <label className="mb-2 block text-[14px] font-medium text-[var(--dark)]">
                  Password {editingUser ? "(Leave blank to keep)" : "*"}
                </label>

                <input
                  name="password"
                  type="password"
                  value={form.password}
                  onChange={handleChange}
                  placeholder="Enter password"
                  autoComplete="new-password"
                  className={inputClass("password")}
                />

                {errors.password && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.password}
                  </p>
                )}
              </div>

              {/* CONFIRM PASSWORD */}
              <div className="mb-6">
                <label className="mb-2 block text-[14px] font-medium text-[var(--dark)]">
                  Confirm Password {editingUser ? "" : "*"}
                </label>

                <input
                  name="confirmPassword"
                  type="password"
                  value={form.confirmPassword}
                  onChange={handleChange}
                  placeholder="Confirm password"
                  autoComplete="new-password"
                  className={inputClass("confirmPassword")}
                />

                {errors.confirmPassword && (
                  <p className="mt-1 text-[12px] text-red-500">
                    {errors.confirmPassword}
                  </p>
                )}
              </div>

              {/* FORM BUTTONS */}
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={closeModal}
                  className="h-[44px] rounded-lg border border-[var(--border)] px-5 text-[14px] font-medium text-[var(--dark)]"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="h-[44px] rounded-lg bg-[var(--primary)] px-6 text-[14px] font-medium text-white hover:bg-[var(--primary-hover)]"
                >
                  {editingUser ? "Update User" : "Save User"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-[420px] rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-[22px] font-semibold text-[var(--dark)]">
              Delete User?
            </h2>

            <p className="mt-3 text-[14px] leading-6 text-[var(--secondary)]">
              Are you sure you want to delete{" "}
              <strong>{deleteTarget.fullName}</strong>?
              This action cannot be undone.
            </p>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-[var(--border)] px-5 py-2.5 text-[14px]"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleDelete}
                className="rounded-lg bg-red-600 px-5 py-2.5 text-[14px] font-medium text-white hover:bg-red-700"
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

export default UserManagement;
