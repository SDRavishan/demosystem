import { Navigate, Outlet } from "react-router-dom";
import { useUsers } from "../context/UserContext";

const dashboardRoutes = {
  ADMIN: "/admin/dashboard",
  STORE_MANAGER: "/store/dashboard",
  PRODUCTION_MANAGER: "/production/dashboard",
};

export default function ProtectedRoute({ roles }) {
  const { loggedUser, authLoading, authError, refreshSession } = useUsers();
  if (authLoading)
    return (
      <div role="status" className="p-8 text-[#102040]">
        Checking your session...
      </div>
    );
  if (authError)
    return (
      <div role="alert" className="m-6 rounded-xl bg-white p-6 text-[#102040]">
        <p>{authError}</p>
        <button
          type="button"
          onClick={() => refreshSession()}
          className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-white"
        >
          Retry connection
        </button>
      </div>
    );
  if (!loggedUser) return <Navigate to="/" replace />;
  if (!roles.includes(loggedUser.role)) {
    return <Navigate to={dashboardRoutes[loggedUser.role] || "/"} replace />;
  }
  return <Outlet />;
}
