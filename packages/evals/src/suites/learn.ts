import type { Model } from "../model.ts";
import type { Space, System, Talk } from "../systems/types.ts";

/** The time on the day of a talk at which its server runs. */
export const during = ({ date }: Talk): string => `${date}T12:00:00Z`;

/**
 * Lets a system hear talks, each on the day it took place. Mem0 works out "next month" from the clock of the
 * computer: on today's date it stored a plan of 2023 as one for 2027.
 */
export async function learn(
  system: System,
  space: Space,
  talks: Talk[],
  model: Model,
): Promise<void> {
  if (!system.write) throw new Error("This system cannot learn a conversation");
  for (const talk of talks) {
    if (talk.messages.length === 0) continue;
    const client = await system.open({ ...space, clock: during(talk) }, { harness: true });
    try {
      await system.write(client, talk, model);
    } finally {
      await client.close();
    }
  }
}
