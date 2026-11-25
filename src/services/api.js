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

// Authenticated binary downloads share the same session/401 behavior as JSON calls.
export async function apiFile(path, { signal } = {}) {
  const tokenAtStart = csrfToken;
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: "GET",
      credentials: "include",
      signal,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError(0, {
      code: "NETWORK_ERROR",
      message: "Cannot reach the server. Check your connection and try again.",
    });
  }
  if (!response.ok) {
    let data;
    try {
      data = await response.json();
    } catch {
      data = { message: "Download could not be completed. Please try again." };
    }
    if (response.status === 401 && tokenAtStart === csrfToken) {
      clearCsrf();
      window.dispatchEvent(new Event("auth:expired"));
    }
    throw new ApiError(response.status, data);
  }
  if (
    !(response.headers.get("Content-Type") ?? "")
      .toLowerCase()
      .startsWith("application/pdf")
  )
    throw new ApiError(502, {
      message: "The server did not return a PDF. Please try again.",
    });
  const blob = await response.blob();
  if (signal?.aborted) throw new DOMException("Request aborted", "AbortError");
  if (
    blob.size > 20 * 1024 * 1024 ||
    (await blob.slice(0, 5).text()) !== "%PDF-"
  )
    throw new ApiError(502, {
      message:
        "The PDF download is invalid or too large. Narrow the report filters and try again.",
    });
  const header = response.headers.get("Content-Disposition") ?? "",
    match = /filename="?([A-Za-z0-9_.-]+\.pdf)"?/i.exec(header);
  return { blob, filename: match?.[1] ?? "sumithra-report.pdf" };
}