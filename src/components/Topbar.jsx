import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useUsers } from "../context/UserContext";

export default function Topbar({ onMenuClick, role, name }) {
  const { loggedUser, logout } = useUsers();
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  async function signOut() {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      await logout();
      navigate("/", { replace: true });
    } catch (caught) {
      setError(caught.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return (
    <header className="fixed right-0 top-0 z-30 flex h-[65px] w-full items-center justify-between border-b border-gray-200 bg-white px-4 sm:px-6 lg:w-[calc(100%-270px)] lg:justify-end lg:px-8">
      <button
        type="button"
        onClick={onMenuClick}
        aria-label="Open navigation"
        className="flex items-center justify-center lg:hidden"
      >
        <span className="material-symbols-outlined text-[28px] text-[var(--dark)]">
          menu
        </span>
      </button>
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F4F8FC]">
          <span className="material-symbols-outlined text-[#5F7399]">
            person
          </span>
        </div>
        <div className="hidden sm:block">
          <p className="text-[15px] font-medium text-[var(--dark)]">{role}</p>
          <p className="text-[13px] text-[var(--secondary)]">
            {loggedUser?.fullName || name}
          </p>
        </div>
        <button
          type="button"
          onClick={signOut}
          disabled={saving}
          className="ml-2 rounded-lg border border-[var(--border)] px-3 py-2 text-[12px] font-medium text-[var(--dark)] hover:bg-[#F4F8FC] disabled:opacity-50"
        >
          {saving ? "Signing out..." : "Sign out"}
        </button>
      </div>
      {error && (
        <div
          role="alert"
          className="absolute right-4 top-[70px] max-w-[360px] rounded-lg border border-red-200 bg-red-50 p-3 text-[12px] text-red-700"
        >
          {error}
        </div>
      )}
    </header>
  );
}
