import StoreManagerLayout from "../../layouts/StoreManagerLayout";
import Dashboard from "../shared/Dashboard";

function StoreManagerDashboard() {
  return (
    <Dashboard
      Layout={StoreManagerLayout}
      role="STORE_MANAGER"
    />
  );
}

export default StoreManagerDashboard;