/** An error whose message is written for the person using the app. */
export class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}

/** Forge shows its own consent screen for this error, so it must never be swallowed. */
export const needsConsent = (error) => error?.name === "NEEDS_AUTHENTICATION_ERR";

/** Turns any error into { code, message }, without leaking internals. */
export function describeError(error) {
  if (error?.name === "AppError" || error?.name === "EngineError") return { code: error.code, message: error.message };
  // Only the kind of error is logged: messages can hold ticket or contract text.
  console.error(`Unexpected error: ${error?.name ?? "unknown"} ${error?.code ?? ""}`);
  return { code: "INTERNAL", message: "Something went wrong. Nothing was changed by this last step. Try again." };
}
