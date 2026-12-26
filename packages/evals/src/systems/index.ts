import { mem0 } from "./mem0.ts";
import { memlantern } from "./memlantern.ts";
import { none } from "./none.ts";
import { official } from "./official.ts";
import type { System } from "./types.ts";

export const systems: Record<string, System> = { none, official, mem0, memlantern };
