import {
  createContext,
  useContext,
} from "react";

import {
  useWarehouseStock,
} from "./WarehouseStockContext";

const StockAdjustmentContext =
  createContext(null);

export function StockAdjustmentProvider({
  children,
}) {
  const {
    adjustmentRequests,
    getStockSnapshot,
    submitAdjustmentRequest,
    getAdjustmentReview,
    reviewAdjustmentRequest,
    storageError,
  } = useWarehouseStock();

  return (
    <StockAdjustmentContext.Provider
      value={{
        adjustmentRequests,
        getStockSnapshot,
        submitAdjustmentRequest,
        getAdjustmentReview,
        reviewAdjustmentRequest,
        storageError,
      }}
    >
      {children}
    </StockAdjustmentContext.Provider>
  );
}

export function useStockAdjustments() {
  const context = useContext(
    StockAdjustmentContext
  );

  if (!context) {
    throw new Error(
      "useStockAdjustments must be used inside StockAdjustmentProvider"
    );
  }

  return context;
}