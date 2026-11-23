export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function parse(schema, body) {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const fields = {};
  for (const issue of result.error.issues) {
    const name = issue.path[0];
    if (name && !fields[name]) fields[name] = issue.message;
  }
  throw new ApiError(
    400,
    "VALIDATION_ERROR",
    "Please check the submitted details.",
    fields,
  );
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof ApiError) {
    return res.status(error.status).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.fields ? { fields: error.fields } : {}),
      requestId: req.requestId,
    });
  }
  if (
    error.type === "entity.parse.failed" ||
    error.type === "entity.too.large"
  ) {
    return res.status(error.type === "entity.too.large" ? 413 : 400).json({
      success: false,
      code: "INVALID_BODY",
      message: "Invalid or oversized JSON body.",
    });
  }
  if (error.code === "ER_DUP_ENTRY") {
    return res
      .status(409)
      .json({
        success: false,
        code: "DUPLICATE",
        message: "This username already exists.",
      });
  }
  if (error.code === "ER_NO_REFERENCED_ROW_2") {
    return res
      .status(409)
      .json({
        success: false,
        code: "LOCATION_CHANGED",
        message: "The selected location is no longer available.",
      });
  }
  const temporary = [
    "ECONNREFUSED",
    "ETIMEDOUT",
    "ECONNRESET",
    "EPIPE",
    "PROTOCOL_CONNECTION_LOST",
    "ER_CON_COUNT_ERROR",
    "ER_SERVER_SHUTDOWN",
    "ER_LOCK_DEADLOCK",
    "ER_LOCK_WAIT_TIMEOUT",
  ].includes(error.code);
  // Do not log error.message, SQL, request bodies, cookies or credentials.
  console.error(
    JSON.stringify({
      requestId: req.requestId,
      code: error.code || "INTERNAL_ERROR",
    }),
  );
  res.status(temporary ? 503 : 500).json({
    success: false,
    code: temporary ? "SERVICE_UNAVAILABLE" : "INTERNAL_ERROR",
    message: temporary
      ? "Service temporarily unavailable. Please try again."
      : "An unexpected error occurred.",
    requestId: req.requestId,
  });
}
