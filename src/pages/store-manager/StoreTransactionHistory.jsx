import StoreManagerLayout from "../../layouts/StoreManagerLayout";
import TransactionHistory from "../shared/TransactionHistory";
import { useUsers } from "../../context/UserContext";

function StoreTransactionHistory() {
  const { loggedUser } = useUsers();

  const assignedLocation = loggedUser?.assignedLocation;

  // Prevent showing all locations when none is assigned
  if (!assignedLocation) {
    return (
      <StoreManagerLayout>
        <div className="rounded-xl bg-white p-6 shadow-sm">
          <h2 className="text-[22px] font-semibold text-[var(--dark)]">
            No Storage Location Assigned
          </h2>

          <p className="mt-2 text-[14px] text-[var(--secondary)]">
            Please contact the administrator to assign a
            storage location.
          </p>
        </div>
      </StoreManagerLayout>
    );
  }

  return (
    <TransactionHistory
      Layout={StoreManagerLayout}
      assignedLocation={assignedLocation}
    />
  );
}

export default StoreTransactionHistory;