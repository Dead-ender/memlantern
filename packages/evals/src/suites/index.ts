import { suiteA } from "./a.ts";
import { suiteB } from "./b.ts";
import { suiteC } from "./c.ts";
import { suiteD } from "./d.ts";
import { suiteE } from "./e.ts";
import type { Suite } from "./types.ts";

export const suites: Record<string, Suite> = {
  a: suiteA,
  b: suiteB,
  c: suiteC,
  d: suiteD,
  e: suiteE,
};
