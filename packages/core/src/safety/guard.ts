import { CredentialRefusedError, InvalidScopeError } from "../errors.ts";
import type { Scope } from "../types.ts";
import { findCredentials } from "./credentials.ts";

/** Throws before anything is stored or embedded. Names the field and kind, never the value. */
export function assertNoCredentials(fields: Record<string, string | undefined>): void {
  for (const [field, text] of Object.entries(fields)) {
    if (text === undefined) continue;
    const [found] = findCredentials(text);
    if (found) {
      throw new CredentialRefusedError(
        `Not stored: "${field}" looks like it contains a credential (${found.kind}). Remove it and try again.`,
      );
    }
  }
}

const MAX_SCOPE_LENGTH = 128;

/** Scope names are a hard boundary, so names that look alike but differ are refused. */
export function assertScope(scope: Scope): void {
  for (const field of ["owner", "namespace", "session"] as const) {
    const value = scope[field];
    if (value === undefined && field === "session") continue;
    const problem =
      typeof value !== "string" || value.trim() === ""
        ? "must not be empty"
        : value.length > MAX_SCOPE_LENGTH
          ? `must be at most ${MAX_SCOPE_LENGTH} characters`
          : value !== value.trim()
            ? "must not start or end with a space"
            : /[\p{Cc}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(value)
              ? "must not contain control or invisible characters"
              : value !== value.normalize("NFC")
                ? "must use composed (NFC) characters"
                : undefined;
    if (problem) throw new InvalidScopeError(`${field} ${problem}`);
  }
}
