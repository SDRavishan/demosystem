import { useMemo, useRef, useState } from "react";
import AdminLayout from "../../layouts/AdminLayout";
import { useUsers } from "../../context/UserContext";

const ROLES = {
  ADMIN: "Admin",
  STORE_MANAGER: "Store Manager",
  PRODUCTION_MANAGER: "Production Manager",
};
const EMPTY = {
  fullName: "",
  contactNumber: "",
  email: "",
  role: "",
  assignedLocation: "",
  username: "",
  password: "",
  confirmPassword: "",
  isActive: true,
};
const inputClass =
  "h-[46px] w-full rounded-lg border border-[var(--border)] bg-white px-3 text-[13px] text-[var(--dark)] outline-none focus:border-blue-500";

export default function UserManagement() {
  const {
    users,
    loggedUser,
    accountLocations,
    usersLoading,
    usersError,
    refreshUsers,
    addUser,
    updateUser,
    deleteUser,
  } = useUsers();
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [target, setTarget] = useState(null);
  const [form, setForm] = useState({ ...EMPTY });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [pageError, setPageError] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users.filter((user) =>
      [
        user.userCode,
        user.fullName,
        user.username,
        user.email,
        user.role,
        user.assignedLocation,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [users, search]);

  function open(user = null) {
    setEditing(user);
    setForm(
      user
        ? {
            fullName: user.fullName,
            contactNumber: user.contactNumber || "",
            email: user.email || "",
            role: user.role,
            assignedLocation: user.assignedLocation || "",
            username: user.username,
            password: "",
            confirmPassword: "",
            isActive: user.isActive !== false,
          }
        : { ...EMPTY },
    );
    setErrors({});
    setModal(true);
  }
  function close() {
    if (!busy.current) setModal(false);
  }
  function change(event) {
    const { name, value, type, checked } = event.target;
    setForm((old) => ({
      ...old,
      [name]: type === "checkbox" ? checked : value,
    }));
    setErrors((old) => ({ ...old, [name]: "", general: "" }));
  }
  async function save(event) {
    event.preventDefault();
    if (busy.current) return;
    const next = {};
    if (!form.fullName.trim()) next.fullName = "Full name is required.";
    if (!/^0\d{9}$/.test(form.contactNumber.replace(/\s/g, "")))
      next.contactNumber = "Enter a valid 10-digit contact number.";
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) ||
      form.email.trim().length > 254
    )
      next.email = "Enter a valid email address.";
    if (!ROLES[form.role]) next.role = "Select a role.";
    if (
      !accountLocations.some(
        (location) => location.code === form.assignedLocation,
      )
    )
      next.assignedLocation = "Select an active location.";
    if (!/^[A-Za-z0-9._-]{3,50}$/.test(form.username.trim()))
      next.username =
        "Use 3–50 letters, numbers, dots, underscores or hyphens.";
    if (!editing || form.password) {
      if (
        form.password.length < 15 ||
        new TextEncoder().encode(form.password).length > 72
      ) {
        next.password =
          "Use at least 15 characters and at most 72 UTF-8 bytes.";
      }
    }
    if (form.password !== form.confirmPassword)
      next.confirmPassword = "Passwords do not match.";
    setErrors(next);
    if (Object.keys(next).length) return;
    busy.current = true;
    setSaving(true);
    try {
      const { isActive, ...details } = form;
      if (editing) await updateUser({ ...details, isActive, id: editing.id });
      else await addUser(details);
      setModal(false);
      setMessage(
        editing
          ? "User updated. Security changes require the affected user to sign in again."
          : "User created successfully.",
      );
    } catch (error) {
      setErrors({ ...error.fields, general: error.message });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  async function deactivate() {
    if (!target || busy.current) return;
    busy.current = true;
    setSaving(true);
    setPageError("");
    try {
      await deleteUser(target.id);
      setTarget(null);
      setMessage("User deactivated and sessions revoked.");
    } catch (error) {
      setPageError(error.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const self = editing?.id === loggedUser?.id;
  const missingEmails = users.filter(
    (user) =>
      user.isActive &&
      ["ADMIN", "STORE_MANAGER", "PRODUCTION_MANAGER"].includes(user.role) &&
      !user.email,
  ).length;
  return (
    <AdminLayout>
      <h1 className="text-[34px] font-semibold text-[var(--dark)]">
        User Management
      </h1>
      <p className="mt-1 text-[15px] text-[var(--secondary)]">
        Manage system users and their assigned storage locations.
      </p>
      {missingEmails > 0 && (
        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-800">
          Add email addresses for {missingEmails} active Admin/Store
          Manager/Production Manager account(s) to prepare stock alerts.
        </p>
      )}
      {(usersError || pageError) && (
        <div
          role="alert"
          className="mt-4 rounded-lg bg-red-50 p-3 text-[13px] text-red-700"
        >
          {usersError || pageError}
          {usersError && (
            <button
              type="button"
              onClick={() => refreshUsers()}
              className="ml-3 font-semibold"
            >
              Retry
            </button>
          )}
        </div>
      )}
      {message && (
        <p
          role="status"
          className="mt-4 rounded-lg bg-green-50 p-3 text-[13px] text-green-700"
        >
          {message}
        </p>
      )}
      <div className="mt-6 flex flex-wrap justify-between gap-3 rounded-xl bg-white p-4 shadow-sm">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Search users"
          placeholder="Search users..."
          className={`${inputClass} sm:max-w-[360px]`}
        />
        <button
          type="button"
          onClick={() => open()}
          disabled={usersLoading || Boolean(usersError)}
          className="rounded-lg bg-[var(--primary)] px-5 py-3 text-[13px] font-medium text-white disabled:opacity-50"
        >
          Add User
        </button>
      </div>
      <section className="mt-4 rounded-xl bg-white p-5 shadow-sm">
        <h2 className="text-[21px] font-semibold text-[var(--dark)]">
          User List
        </h2>
        <div className="mt-4 max-h-[550px] overflow-auto">
          <table className="w-full min-w-[1250px] text-left">
            <thead className="sticky top-0 bg-[#F4F6FA]">
              <tr>
                {[
                  "User ID",
                  "Full Name",
                  "Contact No.",
                  "Email",
                  "Role",
                  "Assigned Location",
                  "Username",
                  "Status",
                  "Actions",
                ].map((label) => (
                  <th
                    key={label}
                    scope="col"
                    className="px-3 py-3 text-[12px] font-semibold text-[var(--dark)]"
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!usersLoading &&
                !usersError &&
                filtered.map((user) => (
                  <tr key={user.id} className="border-b border-[var(--border)]">
                    <td className="whitespace-nowrap px-3 py-3 text-[13px] font-medium text-[var(--secondary)]">
                      {user.userCode || "—"}
                    </td>
                    <td className="px-3 py-3 text-[13px] text-[var(--dark)]">
                      {user.fullName}
                    </td>
                    <td className="px-3 py-3 text-[13px] text-[var(--dark)]">
                      {user.contactNumber}
                    </td>
                    <td className="max-w-[240px] break-all px-3 py-3 text-[13px] text-[var(--dark)]">
                      {user.email || (
                        <span className="text-amber-700">Not added</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-[13px] text-[var(--dark)]">
                      {ROLES[user.role]}
                    </td>
                    <td className="px-3 py-3 text-[13px] text-[var(--dark)]">
                      {user.assignedLocation || "-"}
                    </td>
                    <td className="px-3 py-3 text-[13px] text-[var(--dark)]">
                      {user.username}
                    </td>
                    <td className="px-3 py-3 text-[12px]">
                      <span
                        className={
                          user.isActive ? "text-green-700" : "text-red-600"
                        }
                      >
                        {user.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => open(user)}
                          className="rounded border border-[var(--border)] px-3 py-1.5 text-[12px] text-[#315B91]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPageError("");
                            setTarget(user);
                          }}
                          disabled={
                            user.id === loggedUser?.id || !user.isActive
                          }
                          className="rounded border border-red-200 px-3 py-1.5 text-[12px] text-red-600 disabled:opacity-40"
                        >
                          Deactivate
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              {(usersLoading || usersError || filtered.length === 0) && (
                <tr>
                  <td
                    colSpan={9}
                    className="p-10 text-center text-[13px] text-[var(--secondary)]"
                  >
                    {usersLoading
                      ? "Loading users..."
                      : usersError
                        ? "Users unavailable."
                        : "No matching users found."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      {modal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-modal-title"
            className="max-h-[90dvh] w-full max-w-[550px] overflow-auto rounded-xl bg-white p-6"
          >
            <div className="flex justify-between gap-3">
              <h2
                id="user-modal-title"
                className="text-[23px] font-semibold text-[var(--dark)]"
              >
                {editing ? "Edit User" : "Add User"}
              </h2>
              <button
                type="button"
                disabled={saving}
                onClick={close}
                aria-label="Close popup"
                className="text-[var(--secondary)]"
              >
                ✕
              </button>
            </div>
            <p className="mt-1 text-[13px] text-[var(--secondary)]">
              Enter user details and assign a storage location.
            </p>
            <form onSubmit={save} className="mt-5" noValidate>
              <fieldset disabled={saving} className="space-y-4">
                {[
                  ["fullName", "Full Name *", "text"],
                  ["contactNumber", "Contact Number *", "tel"],
                  ["email", "Email Address *", "email"],
                ].map(([name, label, type]) => (
                  <div key={name}>
                    <label
                      htmlFor={`user-${name}`}
                      className="mb-2 block text-[13px] text-[var(--dark)]"
                    >
                      {label}
                    </label>
                    <input
                      id={`user-${name}`}
                      name={name}
                      type={type}
                      maxLength={type === "email" ? 254 : undefined}
                      autoComplete={type === "email" ? "email" : undefined}
                      value={form[name]}
                      onChange={change}
                      className={inputClass}
                    />
                    {errors[name] && (
                      <p className="mt-1 text-[12px] text-red-600">
                        {errors[name]}
                      </p>
                    )}
                  </div>
                ))}
                <div>
                  <label
                    htmlFor="user-role"
                    className="mb-2 block text-[13px] text-[var(--dark)]"
                  >
                    Role *
                  </label>
                  <select
                    id="user-role"
                    name="role"
                    disabled={self}
                    value={form.role}
                    onChange={change}
                    className={inputClass}
                  >
                    <option value="">Select Role</option>
                    {Object.entries(ROLES).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  {errors.role && (
                    <p className="mt-1 text-[12px] text-red-600">
                      {errors.role}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="user-location"
                    className="mb-2 block text-[13px] text-[var(--dark)]"
                  >
                    Assign Storage Location *
                  </label>
                  <select
                    id="user-location"
                    name="assignedLocation"
                    disabled={self}
                    value={form.assignedLocation}
                    onChange={change}
                    className={inputClass}
                  >
                    <option value="">Select Storage Location</option>
                    {accountLocations.map((location) => (
                      <option key={location.code} value={location.code}>
                        {location.code} - {location.name}
                      </option>
                    ))}
                  </select>
                  {errors.assignedLocation && (
                    <p className="mt-1 text-[12px] text-red-600">
                      {errors.assignedLocation}
                    </p>
                  )}
                </div>
                {[
                  ["username", "Username *", "text"],
                  [
                    "password",
                    editing ? "Password (leave blank to keep)" : "Password *",
                    "password",
                  ],
                  ["confirmPassword", "Confirm Password", "password"],
                ].map(([name, label, type]) => (
                  <div key={name}>
                    <label
                      htmlFor={`user-${name}`}
                      className="mb-2 block text-[13px] text-[var(--dark)]"
                    >
                      {label}
                    </label>
                    <input
                      id={`user-${name}`}
                      name={name}
                      type={type}
                      autoComplete={
                        type === "password" ? "new-password" : "off"
                      }
                      value={form[name]}
                      onChange={change}
                      className={inputClass}
                    />
                    {errors[name] && (
                      <p className="mt-1 text-[12px] text-red-600">
                        {errors[name]}
                      </p>
                    )}
                  </div>
                ))}
                <p className="text-[11px] text-[var(--secondary)]">
                  New passwords: at least 15 characters, maximum 72 UTF-8 bytes.
                </p>
                {editing && (
                  <label className="flex items-center gap-2 text-[13px] text-[var(--dark)]">
                    <input
                      name="isActive"
                      type="checkbox"
                      checked={form.isActive}
                      disabled={self}
                      onChange={change}
                    />
                    Active account
                  </label>
                )}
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
                  onClick={close}
                  className="rounded-lg border border-[var(--border)] px-5 py-3 text-[13px] text-[var(--dark)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[var(--primary)] px-5 py-3 text-[13px] text-white disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save User"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {target && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="deactivate-title"
            className="w-full max-w-[440px] rounded-xl bg-white p-6"
          >
            <h2
              id="deactivate-title"
              className="text-[22px] font-semibold text-[var(--dark)]"
            >
              Deactivate User
            </h2>
            <p className="mt-3 text-[14px] text-[var(--secondary)]">
              Deactivate {target.fullName}? Their login sessions will be
              revoked. Historical records remain available.
            </p>
            {pageError && (
              <p role="alert" className="mt-3 text-[13px] text-red-600">
                {pageError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => setTarget(null)}
                className="rounded-lg border px-4 py-2 text-[13px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={deactivate}
                className="rounded-lg bg-red-600 px-4 py-2 text-[13px] text-white"
              >
                {saving ? "Saving..." : "Deactivate"}
              </button>
            </div>
          </section>
        </div>
      )}
    </AdminLayout>
  );
}
