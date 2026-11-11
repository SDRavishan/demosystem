import AppRoutes from "./routes/AppRoutes";

import { UserProvider } from "./context/UserContext";
import { InventoryProvider } from "./context/InventoryContext";
import { WarehouseStockProvider } from "./context/WarehouseStockContext";
import { TransactionProvider } from "./context/TransactionContext";
import { MaterialRequestProvider } from "./context/MaterialRequestContext";
import { StockAdjustmentProvider } from "./context/StockAdjustmentContext";
import { StockTransferProvider } from "./context/StockTransferContext";

function App() {
  return (
    <UserProvider>
      <InventoryProvider>
        <WarehouseStockProvider>
          <TransactionProvider>
            <MaterialRequestProvider>
              <StockAdjustmentProvider>
                <StockTransferProvider>
                  <AppRoutes />
                </StockTransferProvider>
              </StockAdjustmentProvider>
            </MaterialRequestProvider>
          </TransactionProvider>
        </WarehouseStockProvider>
      </InventoryProvider>
    </UserProvider>
  );
}

export default App;