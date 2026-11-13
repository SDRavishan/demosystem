import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Login from "../pages/auth/Login";
import AdminDashboard from "../pages/admin/AdminDashboard";
import ProductionManagerDashboard from "../pages/production-manager/ProductionManagerDashboard";
import StoreManagerDashboard from "../pages/store-manager/StoreManagerDashboard";
import AdminCurrentStock from "../pages/admin/AdminCurrentStock";
import ProductionCurrentStock from "../pages/production-manager/ProductionCurrentStock";
import StoreCurrentStock from "../pages/store-manager/StoreCurrentStock";
import AdminMaterials from "../pages/admin/AdminMaterials";
import StoreMaterials from "../pages/store-manager/StoreMaterials";

import AdminCategories from "../pages/admin/AdminCategories";
import StoreCategories from "../pages/store-manager/StoreCategories";
import UserManagement from "../pages/admin/UserManagement";
import StorageLocations from "../pages/admin/StorageLocations";
import AdminTransactionHistory from "../pages/admin/AdminTransactionHistory";
import StoreTransactionHistory from "../pages/store-manager/StoreTransactionHistory";
import StockTransaction from "../pages/store-manager/StockTransaction";
import RequestMaterials from "../pages/production-manager/RequestMaterials";
import MaterialRequests from "../pages/store-manager/MaterialRequests";
import StockAdjustment from "../pages/store-manager/StockAdjustment";
import AdjustmentRequests from "../pages/admin/AdjustmentRequests";
import StockTransfer from "../pages/store-manager/StockTransfer";
import AdminReports from "../pages/admin/AdminReports";
import StoreReports from "../pages/store-manager/StoreReports";
import AdminStockAssistant from "../pages/admin/AdminStockAssistant";
import StoreStockAssistant from "../pages/store-manager/StoreStockAssistant";
import ProductionStockAssistant from "../pages/production-manager/ProductionStockAssistant";

function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Login />} />

        <Route
          path="/admin/dashboard"
          element={<AdminDashboard />}
        />

        <Route
          path="*"
          element={<Navigate to="/" replace />}
        />
        <Route
          path="/production/dashboard"
          element={<ProductionManagerDashboard />}
        />
        <Route
        path="/store/dashboard"
        element={<StoreManagerDashboard />}
        />
        <Route
          path="/admin/current-stock"
          element={<AdminCurrentStock />}
        />

        <Route
          path="/production/current-stock"
          element={<ProductionCurrentStock />}
        />

        <Route
          path="/store/current-stock"
          element={<StoreCurrentStock />}
        />

        <Route
          path="/admin/materials"
          element={<AdminMaterials />}
        />

        <Route
          path="/store/materials"
          element={<StoreMaterials />}
        />

        <Route
          path="/admin/categories"
          element={<AdminCategories />}
        />

        <Route
          path="/store/categories"
          element={<StoreCategories />}
        />
        <Route
          path="/admin/users"
          element={<UserManagement />}
        />
        <Route
  path="/admin/locations"
  element={<StorageLocations />}
/>
      <Route
  path="/admin/history"
  element={<AdminTransactionHistory />}
/>

<Route
  path="/store/history"
  element={<StoreTransactionHistory />}
/>
      
      <Route
  path="/store/stock-transaction"
  element={<StockTransaction />}
/>

<Route
  path="/production/request-materials"
  element={<RequestMaterials />}
/>

<Route
  path="/store/material-requests"
  element={<MaterialRequests />}
/>

<Route
  path="/store/stock-adjustment"
  element={<StockAdjustment />}
/>

<Route
  path="/admin/adjustments"
  element={<AdjustmentRequests />}
/>

<Route
  path="/store/stock-transfer"
  element={<StockTransfer />}
/>

<Route
  path="/admin/reports"
  element={<AdminReports />}
/>

<Route
  path="/store/reports"
  element={<StoreReports />}
/>

<Route
  path="/admin/stock-assistant"
  element={<AdminStockAssistant />}
/>

<Route
  path="/store/stock-assistant"
  element={<StoreStockAssistant />}
/>

<Route
  path="/production/stock-assistant"
  element={<ProductionStockAssistant />}
/>

      </Routes>

    </BrowserRouter>
  );
}

export default AppRoutes;