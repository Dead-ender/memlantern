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

/** Checks a fact in both fields and in the ways they read together: "wifi password" and "Tiger@99". */
export function assertSafeFact(subject: string, fact: string): void {
  assertNoCredentials({ fact: `${subject} ${fact}` });
  assertNoCredentials({ fact: `${subject} is ${fact}` });
  if (!/\s/.test(fact)) assertNoCredentials({ fact: `${subject}: ${fact}` });
}

const ASKED_FOR = /\b(password|passwd|passcode|passphrase|pwd|pin|api[ _-]?key|secret|token)\b/i;
const ANSWER_START = /^(?:(?:sure|ok|yes|it['’]?s|it is|that['’]?s|here(?: it is)?)[\s,:.-]+)+/i;

/** Which messages hold a credential, alone or as the answer to "What is the password?". */
export function credentialMessages(texts: string[]): boolean[] {
  return texts.map((text, i) => {
    if (findCredentials(text).length > 0) return true;
    const question = texts[i - 1] ?? "";
    const asked = question.includes("?") ? ASKED_FOR.exec(question)?.[1] : undefined;
    if (!asked) return false;
    return findCredentials(`${asked} is ${text.trim().replace(ANSWER_START, "")}`).length > 0;
  });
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
