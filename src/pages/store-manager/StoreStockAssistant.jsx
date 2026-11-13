import StoreManagerLayout from "../../layouts/StoreManagerLayout";
import StockAssistant from "../shared/StockAssistant";

function StoreStockAssistant() {
  return (
    <StockAssistant
      Layout={StoreManagerLayout}
      role="STORE_MANAGER"
    />
  );
}

export default StoreStockAssistant;
