import type { z } from "zod";
import { LlmJsonError } from "../errors.ts";
import type { ChatRequest, LlmClient } from "./client.ts";

type Parsed<T> = { value: T } | { problem: string };

function parse<T>(text: string, schema: z.ZodType<T>): Parsed<T> {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?\s*```\s*$/i.exec(text);
  let data: unknown;
  try {
    data = JSON.parse(fenced?.[1] ?? text);
  } catch {
    return { problem: "It was not valid JSON." };
  }
  const result = schema.safeParse(data);
  if (result.success) return { value: result.data };
  const issues = result.error.issues.slice(0, 10);
  return {
    problem: issues.map((i) => `${i.path.join(".") || "(top level)"}: ${i.message}`).join("\n"),
  };
}

/** Asks for JSON in a given shape. One repair attempt, then an error: gaps are never filled in. */
export async function completeJson<T>(
  client: LlmClient,
  request: ChatRequest,
  schema: z.ZodType<T>,
): Promise<{ value: T; calls: number }> {
  const first = await client.chat({ ...request, json: true });
  const result = parse(first.content, schema);
  if ("value" in result) return { value: result.value, calls: 1 };

  const second = await client.chat({
    ...request,
    json: true,
    messages: [
      ...request.messages,
      { role: "assistant", content: first.content },
      {
        role: "user",
        content: `That reply could not be used. ${result.problem}\nReply again with the corrected JSON only.`,
      },
    ],
  });
  const repaired = parse(second.content, schema);
  if ("value" in repaired) return { value: repaired.value, calls: 2 };
  throw new LlmJsonError("The model did not return usable JSON, even after one repair attempt");
}
