import ProductionManagerLayout from "../../layouts/ProductionManagerLayout";
import StockAssistant from "../shared/StockAssistant";
export default function ProductionStockAssistant() {
  return (
    <StockAssistant
      Layout={ProductionManagerLayout}
      role="PRODUCTION_MANAGER"
    />
  );
}