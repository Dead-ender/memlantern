/** Base class. Messages are safe to show and log: they never contain user text or secrets. */
export class RecallKitError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class ConfigError extends RecallKitError {}
export class InvalidScopeError extends RecallKitError {}
export class CredentialRefusedError extends RecallKitError {}

export class InvalidInputError extends RecallKitError {}
export class StoreError extends RecallKitError {}
/** The database was made with another embedding model, so its vectors cannot be compared. */
export class EmbedderMismatchError extends StoreError {}
export class FactNotFoundError extends StoreError {}
/** The fact to correct has already been corrected. The message names the current one. */
export class FactReplacedError extends StoreError {}
export class EmbedderError extends RecallKitError {}

/** An LLM call failed after retries, or in a way that retrying cannot fix. */
export class LlmError extends RecallKitError {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}
/** The daily request budget is used up. Safe to resume after the next UTC midnight. */
export class LlmBudgetError extends RecallKitError {}
/** The call would cost money beyond the cap. */
export class LlmCostError extends RecallKitError {}
/** The model did not return the requested JSON, even after one repair attempt. */
export class LlmJsonError extends RecallKitError {}

/** SQLite's primary result codes that a user can do something about. */
const SQLITE_PROBLEMS: Record<number, string> = {
  5: "The memory database is busy, because another program is writing to it. Try again.",
  8: "The memory database is read-only. Check the permissions of the file and its folder.",
  10: "The memory database could not be read or written, because of a disk problem.",
  11: "The memory database is damaged. Restore it from a backup.",
  13: "The disk is full, so nothing was stored.",
  26: "The memory database is damaged, or it is not a database.",
};

/** A message that is safe to show, or undefined if the error could contain what the user wrote. */
export function safeMessage(error: unknown): string | undefined {
  if (error instanceof RecallKitError) return error.message;
  const { code, errcode } = (error ?? {}) as { code?: unknown; errcode?: unknown };
  // The lowest byte is the primary code.
  if (code === "ERR_SQLITE_ERROR" && typeof errcode === "number")
    return SQLITE_PROBLEMS[errcode & 0xff];
  return undefined;
}
