import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { api, clearCsrf, setCsrf } from "../services/api";

const UserContext = createContext(null);

export function UserProvider({ children }) {
  const [loggedUser, setLoggedUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [users, setUsers] = useState([]);
  const [accountLocations, setAccountLocations] = useState([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState("");
  const currentUser = useRef(null);
  const generation = useRef(0);
  const usersRequest = useRef(0);

  const acceptUser = useCallback((user) => {
    const old = currentUser.current;
    if (
      old?.id !== user?.id ||
      old?.role !== user?.role ||
      old?.assignedLocation !== user?.assignedLocation
    ) {
      generation.current += 1;
      setUsersLoading(user?.role === "ADMIN");
      setUsersError("");
    }
    currentUser.current = user;
    setLoggedUser(user);
    if (!user) {
      clearCsrf();
      setUsers([]);
      setAccountLocations([]);
      setUsersError("");
    }
  }, []);

  const refreshSession = useCallback(
    async (signal) => {
      const started = generation.current;
      try {
        const result = await api("/auth/me", { signal });
        if (signal?.aborted || started !== generation.current) return;
        setCsrf(result.csrfToken);
        acceptUser(result.user);
        setAuthError("");
      } catch (error) {
        if (error.name === "AbortError" || started !== generation.current)
          return;
        if (error.status === 401) {
          acceptUser(null);
          setAuthError("");
        } else {
          // A server outage does not prove the user logged out.
          setAuthError(error.message);
        }
      } finally {
        if (!signal?.aborted) setAuthLoading(false);
      }
    },
    [acceptUser],
  );

  useEffect(() => {
    const controller = new AbortController();
    function expired() {
      acceptUser(null);
      setAuthError("");
    }
    function focus() {
      if (currentUser.current) refreshSession(controller.signal);
    }
    window.addEventListener("auth:expired", expired);
    window.addEventListener("focus", focus);
    refreshSession(controller.signal);
    return () => {
      controller.abort();
      window.removeEventListener("auth:expired", expired);
      window.removeEventListener("focus", focus);
    };
  }, [acceptUser, refreshSession]);

  const refreshUsers = useCallback((signal) => {
    const actor = currentUser.current;
    const started = generation.current;
    const serial = ++usersRequest.current;
    if (actor?.role !== "ADMIN") return Promise.resolve();
    return Promise.all([
      api("/users", { signal }),
      api("/users/locations", { signal }),
    ])
      .then(([people, places]) => {
        if (
          !signal?.aborted &&
          serial === usersRequest.current &&
          started === generation.current &&
          currentUser.current?.id === actor.id
        ) {
          setUsersError("");
          setUsers(people.users);
          setAccountLocations(places.locations);
        }
      })
      .catch((error) => {
        if (
          error.name !== "AbortError" &&
          serial === usersRequest.current &&
          started === generation.current &&
          currentUser.current?.id === actor.id
        ) {
          setUsersError(error.message);
        }
      })
      .finally(() => {
        if (!signal?.aborted && serial === usersRequest.current)
          setUsersLoading(false);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (loggedUser?.role === "ADMIN") refreshUsers(controller.signal);
    return () => controller.abort();
  }, [loggedUser?.id, loggedUser?.role, refreshUsers]);

  useEffect(() => {
    const controller = new AbortController();
    function locationsChanged() {
      refreshUsers(controller.signal);
      if (currentUser.current) refreshSession(controller.signal);
    }
    function focusUsers() {
      refreshUsers(controller.signal);
    }
    window.addEventListener("inventory:locations-changed", locationsChanged);
    window.addEventListener("focus", focusUsers);
    return () => {
      controller.abort();
      window.removeEventListener(
        "inventory:locations-changed",
        locationsChanged,
      );
      window.removeEventListener("focus", focusUsers);
    };
  }, [refreshUsers, refreshSession]);

  async function reloadUsers() {
    setUsersLoading(true);
    setUsersError("");
    await refreshUsers();
  }

  async function login({ username, password, rememberMe }) {
    generation.current += 1;
    const result = await api("/auth/login", {
      method: "POST",
      body: { username, password, rememberMe },
    });
    setCsrf(result.csrfToken);
    acceptUser(result.user);
    setAuthError("");
    return result.user;
  }

  async function logout(all = false) {
    generation.current += 1;
    try {
      await api(all ? "/auth/logout-all" : "/auth/logout", {
        method: "POST",
        body: {},
      });
    } catch (error) {
      if (error.status !== 401) throw error;
    }
    acceptUser(null);
    setAuthError("");
  }

  async function addUser(form) {
    const result = await api("/users", { method: "POST", body: form });
    setUsers((previous) => [result.user, ...previous]);
    return result.user;
  }

  async function updateUser(form) {
    const { id, ...body } = form;
    const result = await api(`/users/${encodeURIComponent(id)}`, {
      method: "PUT",
      body,
    });
    if (result.reauthenticate) {
      acceptUser(null);
    } else {
      setUsers((previous) =>
        previous.map((user) => (user.id === id ? result.user : user)),
      );
      if (currentUser.current?.id === id) acceptUser(result.user);
    }
    return result.user;
  }

  async function deleteUser(id) {
    await api(`/users/${encodeURIComponent(id)}`, { method: "DELETE" });
    setUsers((previous) =>
      previous.map((user) =>
        user.id === id ? { ...user, isActive: false } : user,
      ),
    );
  }

  return (
    <UserContext.Provider
      value={{
        loggedUser,
        authLoading,
        authError,
        login,
        logout,
        refreshSession,
        users,
        usersLoading,
        usersError,
        accountLocations,
        refreshUsers: reloadUsers,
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
  if (!context) throw new Error("useUsers must be used inside UserProvider");
  return context;
}
