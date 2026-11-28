import ProductionManagerLayout from "../../layouts/ProductionManagerLayout";
import Dashboard from "../shared/Dashboard";

export default function ProductionManagerDashboard() {
  return (
    <Dashboard Layout={ProductionManagerLayout} role="PRODUCTION_MANAGER" />
  );
}