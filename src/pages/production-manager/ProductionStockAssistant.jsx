import ProductionManagerLayout from "../../layouts/ProductionManagerLayout";
import StockAssistant from "../shared/StockAssistant";

function ProductionStockAssistant() {
  return (
    <StockAssistant
      Layout={ProductionManagerLayout}
      role="PRODUCTION_MANAGER"
    />
  );
}

export default ProductionStockAssistant;