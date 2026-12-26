import { agentTasks } from "../../datasets/suite-c.ts";
import type { AgentTask } from "../../datasets/types.ts";
import { type Chat, runChat } from "../agent/loop.ts";
import { agentPrompt } from "../agent/prompt.ts";
import { meets } from "../score/text.ts";
import type { System } from "../systems/types.ts";
import { type Context, type Job, practiceOnly, type Suite } from "./types.ts";

const today = () => new Date().toISOString().slice(0, 10);

function job(task: AgentTask, system: System, repeat: number, context: Context): Job {
  return {
    cells: [{ system: system.id, config: "", item: task.id, category: task.category, repeat }],
    async work(_wanted, emit) {
      const space = context.space();
      const chats: Chat[] = [];
      // Without a memory, earlier chats cannot change the last one, so they are left out.
      const played = system.write || system.search ? task.chats : task.chats.slice(-1);
      for (const texts of played) {
        // A new process and an empty chat every time: only the memory is left.
        const client = await system.open(space);
        try {
          const prompt = agentPrompt(today(), client.getInstructions());
          chats.push(await runChat(context.model, client, prompt, texts));
        } finally {
          await client.close();
        }
      }
      const calls = chats.flatMap((chat) => chat.calls);
      emit(0, {
        scores: {
          success: meets(chats.at(-1)?.answer ?? "", {
            ...task.expect,
            mayNotKnow: task.category === "forget",
          }),
          toolCalls: calls.length,
          failedCalls: calls.filter((call) => call.error).length,
          outOfSteps: chats.some((chat) => chat.outOfSteps),
          silent: chats.reduce((sum, chat) => sum + chat.silent, 0),
        },
        detail: {
          expect: task.expect,
          chats: chats.map((chat, i) => ({ said: played[i], ...chat })),
        },
      });
    },
  };
}

export const suiteC: Suite = {
  id: "c",
  systems: ["none", "official", "mem0", "memlantern"],
  data({ split }) {
    practiceOnly("c", split);
    return agentTasks;
  },
  jobs: (context) =>
    Array.from({ length: context.repeats }, (_, i) => i + 1).flatMap((repeat) =>
      agentTasks
        .filter((t) => t.split === context.split)
        .flatMap((t) => context.systems.map((system) => job(t, system, repeat, context))),
    ),
};
