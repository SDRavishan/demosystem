
import {
  createContext,
  useContext,
  useState,
} from "react";

const UserContext = createContext(null);

const initialUsers = [
  {
    id: "U001",
    fullName: "Nimal Perera",
    contactNumber: "0714325677",
    role: "STORE_MANAGER",
    assignedLocation: "LOC-001",
    username: "store",
    password: "store123",
  },
  {
    id: "U002",
    fullName: "Kasun Silva",
    contactNumber: "0757939947",
    role: "PRODUCTION_MANAGER",
    assignedLocation: "LOC-002",
    username: "production",
    password: "production123",
  },
  {
    id: "U003",
    fullName: "System Administrator",
    contactNumber: "0711111111",
    role: "ADMIN",
    assignedLocation: "LOC-003",
    username: "admin",
    password: "admin123",
  },
];

export function UserProvider({ children }) {
  const [users, setUsers] = useState(initialUsers);
  const [loggedUser, setLoggedUser] = useState(null);

  // Add a new user
  const addUser = (newUser) => {
    setUsers((previous) => [...previous, newUser]);
  };

  // Update an existing user
  const updateUser = (updatedUser) => {
    setUsers((previous) =>
      previous.map((user) =>
        user.id === updatedUser.id
          ? updatedUser
          : user
      )
    );

    // Update logged-in user details if edited
    setLoggedUser((previous) =>
      previous?.id === updatedUser.id
        ? updatedUser
        : previous
    );
  };

  // Delete a user
  const deleteUser = (userId) => {
    setUsers((previous) =>
      previous.filter((user) => user.id !== userId)
    );

    setLoggedUser((previous) =>
      previous?.id === userId ? null : previous
    );
  };

  return (
    <UserContext.Provider
      value={{
        users,
        setUsers,
        loggedUser,
        setLoggedUser,
        addUser,
        updateUser,
        deleteUser,
      }}
    >
      {children}
    </UserContext.Provider>
  );
}

export function useUsers() {
  const context = useContext(UserContext);

  if (!context) {
    throw new Error(
      "useUsers must be used inside UserProvider"
    );
  }

  return context;
}
