import AdminLayout from "../../layouts/AdminLayout";
import StockAssistant from "../shared/StockAssistant";
export default function AdminStockAssistant() {
  return <StockAssistant Layout={AdminLayout} role="ADMIN" />;
}