// Runs the evals. Example: npm run eval -- --suite c --systems none,memlantern --split dev
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "@memlantern/core";
import { PROTOCOL_VERSION } from "./index.ts";
import { Model, openProxy, RunStopped } from "./model.ts";
import { cacheDir, resultsDir, root } from "./paths.ts";
import { report } from "./report.ts";
import { Results } from "./results.ts";
import { runJobs, startable } from "./runner.ts";
import { suites as allSuites } from "./suites/index.ts";
import { type Context, spaces } from "./suites/types.ts";
import { systems as allSystems } from "./systems/index.ts";

const USAGE = `npm run eval -- [options]
  --suite a,b,c,d,e     which suites (default: all)
  --systems none,official,mem0,memlantern   which systems (default: all)
  --split dev|test      default: dev. test also needs --reviewed
  --repeats n           only suite C (default: 1 on dev, 3 on test)
  --only text           only items whose name contains this
  --locomo file         the LoCoMo data (default: .cache/datasets/locomo10.json)
  --resume id           continue a run, with the same options as before
  --reviewed            the cases of the test split have been checked by a person
Settings: LLM_BASE_URL, LLM_MODELS (one model), OLLAMA_URL, EVAL_CONTEXT (tokens the model can read)`;
/** For schedulers: try again later. */
const PAUSED = 75;
const EMBED_MODEL = "nomic-embed-text";

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** Changes with every edit of the code that is measured or that measures. */
function codeHash(): string {
  const packages = join(root, "..");
  const files = ["core/src", "server/src", "evals/src", "evals/datasets"]
    .flatMap((dir) =>
      readdirSync(join(packages, dir), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.(ts|md|sql)$/.test(entry.name))
        .map((entry) => join(entry.parentPath, entry.name)),
    )
    .sort();
  return sha(
    files.map((file) => `${file.slice(packages.length)} ${sha(readFileSync(file))}`).join("\n"),
  );
}

function git(...args: string[]): string {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

type Tag = { name: string; digest: string };
async function ollama<T>(url: string, path: string, body?: object): Promise<T | undefined> {
  try {
    const response = await fetch(`${url}${path}`, {
      signal: AbortSignal.timeout(10_000),
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    return response.ok ? ((await response.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}

const list = (text: string, known: string[], what: string) => {
  const chosen = [
    ...new Set(
      text
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  const wrong = chosen.filter((name) => !known.includes(name));
  if (wrong.length > 0 || chosen.length === 0)
    throw new Error(`Unknown ${what}: ${wrong.join(", ") || "(none)"}. Known: ${known.join(", ")}`);
  return known.filter((name) => chosen.includes(name));
};

async function main(): Promise<number> {
  const { values: o } = parseArgs({
    options: {
      suite: { type: "string", default: Object.keys(allSuites).join(",") },
      systems: { type: "string", default: Object.keys(allSystems).join(",") },
      split: { type: "string", default: "dev" },
      repeats: { type: "string" },
      only: { type: "string", default: "" },
      resume: { type: "string" },
      locomo: { type: "string", default: join(cacheDir, "datasets", "locomo10.json") },
      reviewed: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (o.help) {
    console.log(USAGE);
    return 0;
  }
  if (o.split !== "dev" && o.split !== "test") throw new Error("--split must be dev or test");
  const split = o.split;
  if (split === "test" && !o.reviewed) {
    throw new Error(
      "The test split is for final numbers. A person must read its cases first, then add --reviewed.",
    );
  }
  const repeats = Number(o.repeats ?? (split === "test" ? 3 : 1));
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 20)
    throw new Error("--repeats must be 1 to 20");
  const suiteIds = list(o.suite, Object.keys(allSuites), "suite");
  const systemIds = list(o.systems, Object.keys(allSystems), "system");
  const suites = suiteIds.flatMap((id) => allSuites[id] ?? []);
  const chosen = systemIds.flatMap((id) => allSystems[id] ?? []);

  const { llm } = loadConfig({
    LLM_STATE_DIR: join(cacheDir, "llm"),
    LLM_TIMEOUT_MS: "600000",
    ...process.env,
  });
  if (!llm)
    throw new Error("Set LLM_MODELS, and LLM_BASE_URL for a local model. See .env.example.");
  if (llm.models.length !== 1)
    throw new Error("LLM_MODELS must name exactly one model: a run never mixes models");
  const ollamaUrl = process.env.OLLAMA_URL ?? "http://localhost:11434";
  const tags = (await ollama<{ models: Tag[] }>(ollamaUrl, "/api/tags"))?.models ?? [];
  const digest = (name: string) =>
    tags.find((t) => t.name.replace(/:latest$/, "") === name)?.digest ?? null;
  const [name = ""] = llm.models;
  const shown = await ollama<{ parameters?: string }>(ollamaUrl, "/api/show", { model: name });
  const window = Number(
    process.env.EVAL_CONTEXT ?? /num_ctx\s+(\d+)/.exec(shown?.parameters ?? "")?.[1],
  );
  if (!(window > 0)) throw new Error("Set EVAL_CONTEXT to the number of tokens the model can read");
  if (!digest(EMBED_MODEL)) throw new Error(`Ollama with ${EMBED_MODEL} is needed at ${ollamaUrl}`);

  const locomo = resolve(o.locomo);
  const usable = suites.filter((suite) => {
    try {
      suite.data({ split, locomo });
      return true;
    } catch (error) {
      console.log(`Suite ${suite.id} is left out: ${(error as Error).message}`);
      return false;
    }
  });
  if (usable.length === 0) throw new Error("Nothing to run");
  const pins = {
    protocol: PROTOCOL_VERSION,
    split,
    repeats,
    only: o.only,
    suites: usable.map((s) => s.id),
    systems: Object.fromEntries(chosen.map((s) => [s.id, s.version])),
    model: name,
    modelDigest: digest(name),
    baseUrl: llm.baseUrl,
    window,
    ...(usable.some((s) => s.id === "b") ? { locomo: basename(locomo) } : {}),
    embedModel: EMBED_MODEL,
    embedDigest: digest(EMBED_MODEL),
    datasets: Object.fromEntries(
      usable.map((s) => [s.id, sha(JSON.stringify(s.data({ split, locomo })))]),
    ),
    code: codeHash(),
  };
  const info = {
    commit: git("rev-parse", "HEAD"),
    uncommitted: git("status", "--porcelain") !== "",
    node: process.version,
    cpu: cpus()[0]?.model,
    memoryGb: Math.round(totalmem() / 2 ** 30),
    os: `${platform()} ${release()}`,
  };
  const id =
    o.resume ??
    `${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-${split}`;
  const results = new Results(resultsDir, id, { pins, info, resume: o.resume !== undefined });
  const model = Model.open(llm, window);
  const proxy = await openProxy(model);
  let interrupted = false;
  process.on("SIGINT", () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    console.log("Stopping after this item. Press Ctrl+C again to stop now.");
  });
  const log = (line: string) => console.log(`${new Date().toTimeString().slice(0, 8)} ${line}`);
  log(`Run ${id}`);
  let code = 0;
  let finished = false;
  try {
    const space = spaces(join(results.dir, "work"), { llmUrl: proxy.url, model: name, ollamaUrl });
    const good = await startable(
      chosen.filter((s) => usable.some((suite) => suite.systems.includes(s.id))),
      usable,
      results,
      space,
      log,
    );
    let matched = 0;
    for (const suite of usable) {
      const context: Context = {
        split,
        repeats,
        model,
        space,
        locomo,
        systems: good.filter((s) => suite.systems.includes(s.id)),
      };
      const jobs = suite
        .jobs(context)
        .filter((job) => job.cells.some((c) => c.item.includes(o.only)));
      matched += jobs.length;
      await runJobs(suite.id, jobs, results, model, log, () => interrupted);
    }
    if (matched === 0) throw new Error("No item matches these options");
    finished = true;
    log("Finished");
  } catch (error) {
    if (!(error instanceof RunStopped)) throw error;
    log(`Paused: ${error.message}. Continue with the same options and --resume ${id}`);
    code = PAUSED;
  } finally {
    await proxy.close();
    model.close();
    // The memlantern server is started from source again and again, so an edit would mix two versions.
    const mixed = codeHash() !== pins.code;
    if (mixed) log("The code was changed during this run. Its numbers cannot be used.");
    const text = report(results.meta, results.rows, { complete: finished, mixed });
    writeFileSync(join(results.dir, "report.md"), text);
    results.close();
  }
  log(`Report: ${join(results.dir, "report.md")}`);
  return code;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error((error as Error).message);
    process.exit(1);
  },
);
