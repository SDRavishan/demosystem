import StoreManagerLayout from "../../layouts/StoreManagerLayout";
import Reports from "../shared/Reports";

function StoreReports() {
  return (
    <Reports
      Layout={StoreManagerLayout}
      role="STORE_MANAGER"
    />
  );
}

export default StoreReports;