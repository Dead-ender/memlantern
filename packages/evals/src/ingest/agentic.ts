import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { runChat } from "../agent/loop.ts";
import type { Model } from "../model.ts";
import type { Talk } from "../systems/types.ts";

/** As many messages as memlantern reads at once. */
const PART = 12;

const prompt = (instructions: string | undefined) =>
  `You keep a long-term memory about the people in a conversation, with the tools you have. Read the part of the conversation you are given and store every lasting fact that it contains: who people are, what they have, like, plan and did, with names, numbers and dates. Leave out small talk and what an assistant says.

First look at what is already stored. Add what is new. If something stored has changed, remove the old information and store the new. Work out dates such as "last week" from the date of the conversation. When everything is stored, answer "done".${instructions ? `\n\nInstructions from your tools:\n\n${instructions}` : ""}`;

/** For systems that cannot read conversations themselves: the model does it with the system's own tools. */
export async function agenticIngest(client: Client, talk: Talk, model: Model): Promise<void> {
  const system = prompt(client.getInstructions());
  for (let i = 0; i < talk.messages.length; i += PART) {
    const lines = talk.messages
      .slice(i, i + PART)
      .map(({ role, name, text }) => `${name ?? role}: ${text}`);
    await runChat(model, client, system, [`Conversation of ${talk.date}:\n\n${lines.join("\n")}`]);
  }
}
