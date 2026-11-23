const API_BASE = (import.meta.env.VITE_API_BASE_URL || "/api").replace(
  /\/$/,
  "",
);
let csrfToken = "";

export class ApiError extends Error {
  constructor(status, data) {
    super(data?.message || "The request could not be completed.");
    this.status = status;
    this.code = data?.code;
    this.fields = data?.fields || {};
  }
}

export function clearCsrf() {
  csrfToken = "";
}
export function setCsrf(value) {
  csrfToken = value;
}

export async function api(path, { method = "GET", body, signal } = {}) {
  const tokenAtStart = csrfToken;
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: "include",
      signal,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(!["GET", "HEAD"].includes(method) && csrfToken
          ? { "X-CSRF-Token": csrfToken }
          : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError(0, {
      code: "NETWORK_ERROR",
      message: "Cannot reach the server. Check your connection and try again.",
    });
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new ApiError(response.status, {
      message: "Unexpected server response. Please try again.",
    });
  }
  if (signal?.aborted) throw new DOMException("Request aborted", "AbortError");
  if (!response.ok) {
    if (
      response.status === 401 &&
      path !== "/auth/login" &&
      tokenAtStart === csrfToken
    ) {
      clearCsrf();
      window.dispatchEvent(new Event("auth:expired"));
    }
    throw new ApiError(response.status, data);
  }
  return data;
}
