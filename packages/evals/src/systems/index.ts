import { mem0 } from "./mem0.ts";
import { none } from "./none.ts";
import { official } from "./official.ts";
import { recallkit } from "./recallkit.ts";
import type { System } from "./types.ts";

export const systems: Record<string, System> = { none, official, mem0, recallkit };
