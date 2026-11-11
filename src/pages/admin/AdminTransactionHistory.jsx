import AdminLayout from "../../layouts/AdminLayout";
import TransactionHistory from "../shared/TransactionHistory";

function AdminTransactionHistory() {
  return (
    <TransactionHistory Layout={AdminLayout} />
  );
}

export default AdminTransactionHistory;