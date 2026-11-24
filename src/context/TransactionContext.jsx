import { useWarehouseStock } from "./WarehouseStockContext";

export function TransactionProvider({ children }) {
  return children;
}
export function useTransactions() {
  const {
    transactions,
    addTransaction,
    historyLoading,
    historyError,
    refreshTransactions,
  } = useWarehouseStock();
  return {
    transactions,
    addTransaction,
    historyLoading,
    historyError,
    refreshTransactions,
  };
}
