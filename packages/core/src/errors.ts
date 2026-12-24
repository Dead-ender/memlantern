/** Base class. Messages are safe to show and log: they never contain user text or secrets. */
export class RecallKitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ConfigError extends RecallKitError {}
export class InvalidScopeError extends RecallKitError {}
export class CredentialRefusedError extends RecallKitError {}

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
