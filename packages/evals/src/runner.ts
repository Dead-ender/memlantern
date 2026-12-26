import { type Model, RunStopped } from "./model.ts";
import { type Results, type Row, START_ITEM } from "./results.ts";
import type { Context, Job, Suite } from "./suites/types.ts";
import type { System } from "./systems/types.ts";

const message = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 500);

/** Starts every system once. Those that cannot start get a row that says so, and are left out. */
const START = { config: "", item: START_ITEM, category: "", repeat: 0 };
/** What was used since the row before, because one job can make many rows. */
const less = (all: Row["usage"], before: Row["usage"]): Row["usage"] => ({
  requests: all.requests - before.requests,
  cached: all.cached - before.cached,
  promptTokens: all.promptTokens - before.promptTokens,
  completionTokens: all.completionTokens - before.completionTokens,
  overflows: all.overflows - before.overflows,
});
const nothing = { requests: 0, cached: 0, promptTokens: 0, completionTokens: 0, overflows: 0 };

export async function startable(
  systems: System[],
  suites: Suite[],
  results: Results,
  space: Context["space"],
  log: (line: string) => void,
): Promise<System[]> {
  const good: System[] = [];
  for (const system of systems) {
    const note = (status: "ok" | "did_not_run", error?: string) => {
      for (const suite of suites.filter((s) => s.systems.includes(system.id))) {
        const id = { suite: suite.id, system: system.id, ...START };
        // A good start is only worth a row if it takes back an earlier bad one.
        if (status === "ok" && !results.failedToStart(id)) continue;
        results.add({
          ...id,
          status,
          ...(error === undefined ? {} : { error }),
          scores: {},
          detail: {},
          usage: nothing,
          ms: 0,
          at: new Date().toISOString(),
        });
      }
    };
    try {
      const client = await system.open(space(), { harness: true });
      if (client.getServerCapabilities()?.tools) await client.listTools();
      await client.close();
      good.push(system);
      note("ok");
    } catch (error) {
      log(`${system.id} did not run: ${message(error)}`);
      note("did_not_run", message(error));
    }
  }
  return good;
}

/** Runs what is not done yet. Throws RunStopped if the LLM is gone; everything finished is saved. */
export async function runJobs(
  suite: string,
  jobs: Job[],
  results: Results,
  model: Model,
  log: (line: string) => void,
  stopping: () => boolean = () => false,
): Promise<void> {
  for (const [n, job] of jobs.entries()) {
    const ids = job.cells.map((cell) => ({ suite, ...cell }));
    const open = new Set(ids.flatMap((id, i) => (results.has(id) ? [] : [i])));
    const [first] = ids;
    if (open.size === 0 || !first) continue;
    if (stopping()) throw new RunStopped("Stopped by the user");
    model.begin(first.repeat);
    const started = performance.now();
    let counted = model.usage;
    const save = (i: number, row: Pick<Row, "status" | "scores" | "detail"> & Partial<Row>) => {
      const id = ids[i];
      if (!id || !open.has(i)) throw new Error(`Row ${i} was not asked for`);
      // Checked before saving: a system can swallow an LLM failure and carry on with nothing.
      model.check();
      const { status, scores, detail, error } = row;
      const all = model.usage;
      const usage = less(all, counted);
      counted = all;
      results.add({
        ...id,
        status,
        ...(error === undefined ? {} : { error }),
        scores,
        detail,
        usage,
        ms: Math.round(row.ms ?? performance.now() - started),
        at: new Date().toISOString(),
      });
      open.delete(i);
    };
    let failure = "";
    try {
      await job.work(
        (i) => open.has(i),
        (i, outcome) => save(i, { status: "ok", ...outcome }),
      );
      if (open.size > 0) failure = "The suite gave no result";
    } catch (error) {
      model.check();
      failure = message(error);
    }
    for (const i of [...open]) save(i, { status: "error", error: failure, scores: {}, detail: {} });
    const seconds = Math.round((performance.now() - started) / 1000);
    log(
      `${suite} ${n + 1}/${jobs.length} ${first.system} ${first.item}${first.repeat > 1 ? ` #${first.repeat}` : ""} ${failure ? `ERROR ${failure}` : "ok"} (${seconds} s)`,
    );
  }
}
