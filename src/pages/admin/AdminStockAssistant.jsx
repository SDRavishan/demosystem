import AdminLayout from "../../layouts/AdminLayout";
import StockAssistant from "../shared/StockAssistant";

function AdminStockAssistant() {
  return (
    <StockAssistant
      Layout={AdminLayout}
      role="ADMIN"
    />
  );
}

export default AdminStockAssistant;