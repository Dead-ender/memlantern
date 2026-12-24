import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/** The protocol as it was approved. The case bank inside is the only source of the cases. */
export const protocolFile = fileURLToPath(new URL("../../protocol/Phase6.md", import.meta.url));
export const scoreFile = fileURLToPath(new URL("../../protocol/score.py", import.meta.url));

const Event = z.strictObject({
  key: z.string(),
  at: z.iso.datetime(),
  user: z.enum(["A", "B"]),
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1),
});
const Case = z.strictObject({
  id: z.string(),
  origin: z.enum(["revised", "new"]),
  events: z.array(Event).min(1),
  query: z.string().min(1),
  target: z.string().min(1),
  criterion: z.string().min(1),
  required: z.array(z.string()),
});
export type Case = z.infer<typeof Case>;
export type Part = "practice" | "retrieval" | "agent" | "challenge";
export const PARTS: Part[] = ["practice", "retrieval", "agent", "challenge"];

/** The moment at which every question is asked. */
export const ASKED_AT = "2026-10-01T12:00:00Z";
export const SEEDS = [17, 29, 43];

export const partOf = (id: string) => id.split("-")[0] as Part;
/** "agent-two-hop-03" belongs to the family "two-hop". */
export const familyOf = (id: string) => id.split("-").slice(1, -1).join("-");

export function loadBank(file = protocolFile): { cases: Case[]; hash: string } {
  const text = readFileSync(file, "utf8");
  const block = text.split("```jsonl\n")[1]?.split("\n```")[0];
  if (!block) throw new Error("The protocol file has no case bank");
  const cases = block.split("\n").map((line) => Case.parse(JSON.parse(line)));
  return { cases, hash: createHash("sha256").update(text).digest("hex") };
}
