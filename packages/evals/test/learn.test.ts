import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { expect, test } from "vitest";
import type { Model } from "../src/model.ts";
import { learn } from "../src/suites/learn.ts";
import type { Space, System, Talk } from "../src/systems/types.ts";

function made(failsOn?: string) {
  const log: string[] = [];
  const system: System = {
    id: "made",
    version: "1",
    reads: [],
    accounts: false,
    open: async (space: Space) => {
      const day = space.clock?.slice(0, 10);
      log.push(`open ${day}`);
      return { day, close: async () => void log.push(`close ${day}`) } as unknown as Client;
    },
    write: async (client, talk) => {
      if (talk.date === failsOn) throw new Error("Cannot read this");
      log.push(`write ${talk.date} on ${(client as unknown as { day: string }).day}`);
    },
  };
  return { log, system };
}
const talk = (date: string, text = "hello"): Talk => ({
  date,
  messages: text ? [{ role: "user", text }] : [],
});
const space = { dir: "", llmUrl: "", model: "m", ollamaUrl: "" };

test("every talk is learned on its own day, because a memory may read dates off the clock", async () => {
  const { log, system } = made();
  await learn(
    system,
    space,
    [talk("2023-05-01"), talk("2023-05-02", ""), talk("2023-06-09")],
    {} as Model,
  );
  expect(log).toEqual([
    "open 2023-05-01",
    "write 2023-05-01 on 2023-05-01",
    "close 2023-05-01",
    "open 2023-06-09",
    "write 2023-06-09 on 2023-06-09",
    "close 2023-06-09",
  ]);
});

test("a server is also closed when it cannot learn a talk", async () => {
  const { log, system } = made("2023-05-01");
  await expect(learn(system, space, [talk("2023-05-01")], {} as Model)).rejects.toThrow("Cannot");
  expect(log.at(-1)).toBe("close 2023-05-01");
});
