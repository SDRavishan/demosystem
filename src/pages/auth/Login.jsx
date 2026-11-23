import { useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useUsers } from "../../context/UserContext";
import loginImage from "../../assets/images/login_img.png";

function Login() {
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const navigate = useNavigate();

  const { login, loggedUser, authLoading, authError, refreshSession } =
    useUsers();
  const [submitting, setSubmitting] = useState(false);
  const busy = useRef(false);
  const dashboardRoutes = {
    ADMIN: "/admin/dashboard",
    STORE_MANAGER: "/store/dashboard",
    PRODUCTION_MANAGER: "/production/dashboard",
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy.current) return;
    setError("");
    if (!username.trim() || !password) {
      setError("Please enter your username and password.");
      return;
    }
    busy.current = true;
    setSubmitting(true);
    try {
      const user = await login({
        username: username.trim(),
        password,
        rememberMe,
      });
      setPassword("");
      navigate(dashboardRoutes[user.role] || "/", { replace: true });
    } catch (caught) {
      setError(caught.message);
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div
        role="status"
        className="flex min-h-screen items-center justify-center text-[var(--dark)]"
      >
        Checking your session...
      </div>
    );
  }
  if (loggedUser && !authError) {
    return <Navigate to={dashboardRoutes[loggedUser.role] || "/"} replace />;
  }

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-2">
      {/* LEFT SIDE IMAGE */}
      <section
        className="relative hidden min-h-screen bg-cover bg-center lg:block"
        style={{
          backgroundImage: `url(${loginImage})`,
        }}
      >
        <div className="absolute inset-0 px-14 py-16 xl:px-20 xl:py-20">
          <p className="text-[28px] font-semibold tracking-wide text-[var(--primary)]">
            SUMITHRA GARMENT
          </p>

          <div className="mt-12 max-w-[560px]">
            <h1 className="text-[48px] font-bold leading-[1.15] text-[var(--dark)] xl:text-[54px]">
              Smarter Material
            </h1>

            <h1 className="text-[48px] font-bold leading-[1.15] text-[var(--primary)] xl:text-[54px]">
              Stock Management
            </h1>

            <p className="mt-7 max-w-[500px] text-[19px] leading-8 text-[var(--secondary)]">
              Manage garment materials, monitor stock levels and keep production
              moving efficiently.
            </p>
          </div>
        </div>
      </section>

      {/* RIGHT SIDE LOGIN FORM */}
      <section className="flex min-h-screen items-center justify-center bg-[var(--page-bg)] px-6 py-10">
        <div className="w-full max-w-[560px] rounded-[12px] bg-white px-10 py-12 shadow-lg sm:px-12">
          <h2 className="text-[38px] font-semibold text-[var(--dark)]">
            Welcome Back
          </h2>

          <p className="mt-3 text-[18px] leading-7 text-[var(--secondary)]">
            Sign in to access the garment material stock management system.
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-4 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-800"
            >
              <p>{authError}</p>
              <button
                type="button"
                onClick={() => refreshSession()}
                className="mt-2 font-semibold"
              >
                Retry connection
              </button>
            </div>
          )}

          <form className="mt-8" onSubmit={handleSubmit}>
            <fieldset disabled={submitting} className="min-w-0">
              {/* USERNAME */}
              <div>
                <label
                  htmlFor="login-username"
                  className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                >
                  Username
                </label>

                <div className="flex h-[58px] items-center rounded-[9px] border border-[var(--border)] px-4 transition focus-within:border-[var(--primary)]">
                  <span className="material-symbols-outlined mr-3 text-[22px] text-[var(--secondary)]">
                    person
                  </span>

                  <input
                    id="login-username"
                    type="text"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      setError("");
                    }}
                    placeholder="Enter your username"
                    autoComplete="username"
                    className="w-full bg-transparent text-[14px] text-[var(--dark)] outline-none placeholder:text-[var(--secondary)]"
                  />
                </div>
              </div>

              {/* PASSWORD */}
              <div className="mt-6">
                <label
                  htmlFor="login-password"
                  className="mb-2 block text-[15px] font-medium text-[var(--dark)]"
                >
                  Password
                </label>

                <div className="flex h-[58px] items-center rounded-[9px] border border-[var(--border)] px-4 transition focus-within:border-[var(--primary)]">
                  <span className="material-symbols-outlined mr-3 text-[22px] text-[var(--secondary)]">
                    lock
                  </span>

                  <input
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError("");
                    }}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    className="w-full bg-transparent text-[14px] text-[var(--dark)] outline-none placeholder:text-[var(--secondary)]"
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword((current) => !current)}
                    aria-label={
                      showPassword ? "Hide password" : "Show password"
                    }
                    className="flex items-center text-[var(--secondary)] transition hover:text-[var(--primary)]"
                  >
                    <span className="material-symbols-outlined text-[22px]">
                      {showPassword ? "visibility" : "visibility_off"}
                    </span>
                  </button>
                </div>
              </div>

              {/* ERROR MESSAGE */}
              {error && (
                <div
                  role="alert"
                  className="mt-4 flex items-center gap-2 rounded-[8px] bg-red-50 px-4 py-3 text-[13px] text-red-600"
                >
                  <span className="material-symbols-outlined text-[20px]">
                    error
                  </span>

                  <span>{error}</span>
                </div>
              )}

              {/* REMEMBER ME */}
              <label className="mt-7 flex w-fit cursor-pointer items-center gap-3 text-[14px] text-[var(--dark)]">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="sr-only peer"
                />
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-[4px] border transition peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 ${
                    rememberMe
                      ? "border-[var(--primary)] bg-[var(--primary)]"
                      : "border-[var(--border)] bg-white"
                  }`}
                >
                  {rememberMe && (
                    <span className="material-symbols-outlined text-[15px] text-white">
                      check
                    </span>
                  )}
                </span>
                Remember me
              </label>

              {/* SIGN IN BUTTON */}
              <button
                type="submit"
                className="mt-8 h-[58px] w-full rounded-[9px] bg-[var(--primary)] text-[17px] font-semibold text-white transition duration-200 hover:bg-[var(--primary-hover)]"
              >
                {submitting ? "Signing in..." : "Sign In"}
              </button>
            </fieldset>
          </form>
        </div>
      </section>
    </div>
  );
}

export default Login;
