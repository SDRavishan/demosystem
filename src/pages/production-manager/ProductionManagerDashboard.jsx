import ProductionManagerLayout from "../../layouts/ProductionManagerLayout";
import Dashboard from "../shared/Dashboard";

function ProductionManagerDashboard() {
  return (
    <Dashboard
      Layout={ProductionManagerLayout}
      role="PRODUCTION_MANAGER"
    />
  );
}

export default ProductionManagerDashboard;