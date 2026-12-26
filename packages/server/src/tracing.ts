import { VERSION } from "@memlantern/core";
import type { Log } from "./server.ts";

const FLUSH_MS = 2000;

/** Where to send traces, or undefined if tracing is off. Accepts the address with or without /v1/traces. */
export function tracesUrl(env: Record<string, string | undefined>): string | undefined {
  const own = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
  if (own) return own;
  const base = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim().replace(/\/+$/, "");
  if (!base) return undefined;
  return base.endsWith("/v1/traces") ? base : `${base}/v1/traces`;
}

/**
 * Sends the name and duration of every step to an OpenTelemetry collector, for finding slow ones. Spans hold
 * numbers only, never what the user wrote (see core/telemetry.ts). Returns a function that sends the rest and stops.
 */
export async function startTracing(url: string, log: Log): Promise<() => Promise<void>> {
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) {
    log("traces are off: OTEL_EXPORTER_OTLP_ENDPOINT is not an http address");
    return async () => undefined;
  }
  // Loaded only when needed: most people never use it.
  const [
    { context, trace },
    { AsyncLocalStorageContextManager },
    { OTLPTraceExporter },
    sdk,
    { resourceFromAttributes },
  ] = await Promise.all([
    import("@opentelemetry/api"),
    import("@opentelemetry/context-async-hooks"),
    import("@opentelemetry/exporter-trace-otlp-http"),
    import("@opentelemetry/sdk-trace"),
    import("@opentelemetry/resources"),
  ]);
  const provider = new sdk.TracerProvider({
    // Nothing about this computer or its user.
    resource: resourceFromAttributes({
      "service.name": "memlantern",
      "service.version": VERSION,
    }),
    spanProcessors: [new sdk.BatchSpanProcessor({ exporter: new OTLPTraceExporter({ url }) })],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
  log("traces are on");
  return async () => {
    // A collector that is gone must not keep the server from stopping.
    const late = new Promise<void>((done) => setTimeout(done, FLUSH_MS).unref());
    await Promise.race([provider.shutdown().catch(() => undefined), late]);
    trace.disable();
    context.disable();
  };
}
