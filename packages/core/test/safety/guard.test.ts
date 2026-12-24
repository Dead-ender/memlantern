import { expect, test } from "vitest";
import { CredentialRefusedError, InvalidScopeError } from "../../src/errors.ts";
import { assertNoCredentials, assertScope } from "../../src/safety/guard.ts";

test("refuses a credential, names the field and never repeats the value", () => {
  const act = () => assertNoCredentials({ subject: "wifi", fact: "password: Mango42tree" });
  expect(act).toThrow(CredentialRefusedError);
  expect(act).toThrow(/fact/);
  expect(act).not.toThrow(/Mango/);
});
test("accepts ordinary text and skips missing fields", () => {
  expect(() =>
    assertNoCredentials({ subject: "Tara", fact: "Lives in Pune", session: undefined }),
  ).not.toThrow();
});
test("accepts normal scopes", () => {
  expect(() => assertScope({ owner: "local", namespace: "default" })).not.toThrow();
  expect(() =>
    assertScope({ owner: "तारा", namespace: "work/2026", session: "s-1" }),
  ).not.toThrow();
});
test.each([
  ["empty owner", { owner: "", namespace: "a" }],
  ["blank namespace", { owner: "a", namespace: "  " }],
  ["padded namespace", { owner: "a", namespace: "work " }],
  ["control character", { owner: "a", namespace: "a\u0000b" }],
  ["invisible character", { owner: "a", namespace: "a\u200bb" }],
  ["decomposed accent", { owner: "cafe\u0301", namespace: "a" }],
  ["line separator", { owner: "a", namespace: "a\u2028b" }],
  ["too long", { owner: "a", namespace: "x".repeat(129) }],
  ["empty session", { owner: "a", namespace: "a", session: "" }],
])("refuses scope: %s", (_, scope) => {
  expect(() => assertScope(scope)).toThrow(InvalidScopeError);
});
