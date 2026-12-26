import { SpanStatusCode, trace } from "@opentelemetry/api";

/** The only attributes allowed on spans. None of them can hold what the user wrote. */
export type SpanAttributes = Partial<
  Record<
    "count" | "limit" | "llm_calls" | "attempts" | "prompt_tokens" | "completion_tokens",
    number
  > &
    Record<"cached" | "reranked", boolean>
>;

/** Runs `fn` inside a span. Does nothing extra unless an OpenTelemetry SDK is installed. */
export async function withSpan<T>(
  name: string,
  attributes: SpanAttributes,
  fn: (set: (more: SpanAttributes) => void) => Promise<T>,
): Promise<T> {
  return trace.getTracer("memlantern").startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn((more) => span.setAttributes(more));
    } catch (error) {
      // The name only: a message from another library could contain user text.
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.name : "Error",
      });
      throw error;
    } finally {
      span.end();
    }
  });
}
