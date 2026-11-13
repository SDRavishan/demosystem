import AdminLayout from "../../layouts/AdminLayout";
import Dashboard from "../shared/Dashboard";

function AdminDashboard() {
  return (
    <Dashboard
      Layout={AdminLayout}
      role="ADMIN"
    />
  );
}

export default AdminDashboard;