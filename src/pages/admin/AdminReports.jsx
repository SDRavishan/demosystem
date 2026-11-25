import AdminLayout from "../../layouts/AdminLayout";
import Reports from "../shared/Reports";

export default function AdminReports() {
  return <Reports Layout={AdminLayout} role="ADMIN" />;
}