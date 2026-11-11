import { useWarehouseStock } from "./WarehouseStockContext";

export function TransactionProvider({ children }) {
  return children;
}

export function useTransactions() {
  const {
    transactions,
    addTransaction,
  } = useWarehouseStock();

  return {
    transactions,
    addTransaction,
  };
}