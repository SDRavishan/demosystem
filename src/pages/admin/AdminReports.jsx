import AdminLayout from "../../layouts/AdminLayout";
import Reports from "../shared/Reports";

function AdminReports() {
  return (
    <Reports
      Layout={AdminLayout}
      role="ADMIN"
    />
  );
}

export default AdminReports;