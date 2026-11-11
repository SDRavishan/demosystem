import CategoryManagement from "../shared/CategoryManagement";
import AdminLayout from "../../layouts/AdminLayout";

function AdminCategories() {
  return (
    <CategoryManagement
      Layout={AdminLayout}
    />
  );
}

export default AdminCategories;