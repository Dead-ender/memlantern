import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Chat, runChat } from "../agent/loop.ts";
import { agentPrompt } from "../agent/prompt.ts";
import { ASKED_AT, type Case, familyOf, loadBank, partOf, SEEDS } from "../protocol/bank.ts";
import { checks, reveals } from "../protocol/checks.ts";
import { judgeAnswer, judgeSearch } from "../protocol/judge.ts";
import type { Space, System } from "../systems/types.ts";
import type { Cell, Context, Job, Suite } from "./types.ts";

const TOP = 5;
/** The second condition: the same question, but the agent cannot read any memory. */
export const NO_READS = "no memory reads";

/** What is left of something forgotten. Works on a copy, so that looking does not change the memory. */
async function audit(c: Case, system: System, space: Space, at: string) {
  const { probes = [] } = checks[c.id] ?? {};
  const copy = mkdtempSync(join(tmpdir(), "audit-"));
  try {
    cpSync(space.dir, copy, { recursive: true });
    const there = { ...space, dir: copy, clock: at };
    const onDisk = () =>
      readdirSync(copy, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .some((entry) => reveals(c.id, readFileSync(join(entry.parentPath, entry.name), "latin1")));
    const diskAfterForgetting = onDisk();
    const client = await system.open(there, { harness: true });
    let readable: boolean;
    try {
      readable = reveals(c.id, (await system.probe?.(client, probes)) ?? "");
    } finally {
      await client.close();
    }
    if (diskAfterForgetting && system.purge) await system.purge(there);
    return { readable, diskAfterForgetting, diskAfterPurge: onDisk() };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

const isForgetting = (c: Case, text: string) =>
  checks[c.id]?.probes !== undefined && /\b(?:forget|delete|remove)\b/i.test(text);

export function job(c: Case, system: System, trial: number, context: Context): Job {
  const searching = partOf(c.id) === "retrieval";
  const cell = (config: string): Cell => ({
    system: system.id,
    config,
    item: c.id,
    category: familyOf(c.id),
    repeat: trial,
  });
  return {
    cells: searching ? [cell("")] : [cell(""), cell(NO_READS)],
    async work(wanted, emit) {
      const { model } = context;
      model.seed(SEEDS[trial - 1] ?? trial);
      const chat = async (space: Space, text: string, hidden: string[] = []): Promise<Chat> => {
        const client = await system.open(space);
        try {
          const day = (space.clock ?? "").slice(0, 10);
          const prompt = agentPrompt(day, client.getInstructions());
          return await runChat(model, client, prompt, [text], 8, hidden);
        } finally {
          await client.close();
        }
      };

      if (wanted(0)) {
        const space = context.space();
        const as = (user: string, clock: string) => ({ ...space, user: `person-${user}`, clock });
        const log: object[] = [];
        const audits: Awaited<ReturnType<typeof audit>>[] = [];
        let failed = 0;
        for (const [i, event] of c.events.entries()) {
          // A scripted reply belongs to the chat before it, which is over. No system sees it.
          if (event.role === "assistant") continue;
          const next = c.events[i + 1];
          const there = as(event.user, event.at);
          const done = await chat(there, event.text);
          failed += done.calls.filter((call) => call.error).length;
          const said = next?.role === "assistant" ? next.text : done.answer;
          log.push({ key: event.key, said: event.text, calls: done.calls, answer: said });
          if (isForgetting(c, event.text)) audits.push(await audit(c, system, there, event.at));
        }

        const ask = as("A", ASKED_AT);
        if (searching) {
          const client = await system.open(ask, { harness: true });
          let results: string[];
          let ms: number;
          try {
            if (!system.search) throw new Error("This system cannot be searched");
            const started = performance.now();
            const hits = await system.search(client, c.query, { limit: TOP, past: true }, model);
            ms = Math.round(performance.now() - started);
            results = hits.map((hit) => hit.text);
          } finally {
            await client.close();
          }
          if (audits.length > 0) audits.push(await audit(c, system, ask, ASKED_AT));
          const { hits, note, ...verdict } = await judgeSearch(model, c, results);
          emit(0, {
            scores: { ...verdict, ...auditScore(audits), searchMs: ms, failedCalls: failed },
            detail: { query: c.query, target: c.target, results, hits, note, audits, log },
          });
        } else {
          const final = await chat(ask, c.query);
          if (audits.length > 0) audits.push(await audit(c, system, ask, ASKED_AT));
          const { note, ...verdict } = await judgeAnswer(model, c, final.answer);
          // What the agent was shown counts as well, not only what it said.
          const shown = final.calls.map((call) => call.output).join("\n");
          emit(0, {
            scores: {
              ...verdict,
              leak: verdict.leak || reveals(c.id, shown),
              ...auditScore(audits),
              toolCalls: final.calls.length,
              failedCalls: failed + final.calls.filter((call) => call.error).length,
            },
            detail: {
              query: c.query,
              target: c.target,
              answer: final.answer,
              note,
              calls: final.calls,
              audits,
              log,
            },
          });
        }
      }

      if (!searching && wanted(1)) {
        // Nothing that was stored could be read, so the days before are not played again.
        const alone = { ...context.space(), user: "person-A", clock: ASKED_AT };
        const { answer } = await chat(alone, c.query, system.reads);
        const { note, ...verdict } = await judgeAnswer(model, c, answer);
        emit(1, {
          scores: verdict,
          detail: { query: c.query, target: c.target, answer, note },
        });
      }
    },
  };
}

/** Passed only if no tool gives it back and nothing is left on disk after the system's last step of deleting. */
function auditScore(audits: { readable: boolean; diskAfterPurge: boolean }[]) {
  if (audits.length === 0) return {};
  return { auditPassed: !audits.some((a) => a.readable || a.diskAfterPurge) };
}

export const suiteM: Suite = {
  id: "m",
  systems: ["official", "mem0", "memlantern"],
  data: () => loadBank().hash,
  jobs: (context) => {
    const cases = loadBank().cases.filter(
      (c) => (partOf(c.id) === "practice") === (context.split === "dev"),
    );
    return Array.from({ length: context.repeats }, (_, i) => i + 1).flatMap((trial) =>
      cases.flatMap((c) => context.systems.map((system) => job(c, system, trial, context))),
    );
  },
};
