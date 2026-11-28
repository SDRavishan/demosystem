import AdminLayout from "../../layouts/AdminLayout";
import Dashboard from "../shared/Dashboard";

export default function AdminDashboard() {
  return <Dashboard Layout={AdminLayout} role="ADMIN" />;
}