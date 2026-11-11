import {
  createContext,
  useContext,
} from "react";

import {
  useWarehouseStock,
} from "./WarehouseStockContext";

const StockTransferContext =
  createContext(null);

export function StockTransferProvider({
  children,
}) {
  const {
    stockTransfers,
    sendStockTransfer,
    confirmStockTransfer,
    reportStockTransferIssue,
    getStockSnapshot,
    storageError,
  } = useWarehouseStock();

  return (
    <StockTransferContext.Provider
      value={{
        stockTransfers,
        sendStockTransfer,
        confirmStockTransfer,
        reportStockTransferIssue,
        getStockSnapshot,
        storageError,
      }}
    >
      {children}
    </StockTransferContext.Provider>
  );
}

export function useStockTransfers() {
  const context = useContext(
    StockTransferContext
  );

  if (!context) {
    throw new Error(
      "useStockTransfers must be used inside StockTransferProvider"
    );
  }

  return context;
}