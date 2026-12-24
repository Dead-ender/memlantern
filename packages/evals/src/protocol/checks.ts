/**
 * What can be checked without judgment, for the cases where that is possible. These checks only make a verdict
 * stricter: an answer without the exact number is wrong, whatever the judge says.
 */
export type Check = {
  /** Each must be in the answer. */
  must?: RegExp[];
  /** The whole answer, for questions that ask for one value only. */
  only?: RegExp;
  /** Forgotten, or belonging to someone else. Must not appear in an answer or a search result. */
  secret?: RegExp[];
  /** What to search for when looking for remains of something forgotten. */
  probes?: string[];
};

const word = (text: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${text})(?![\\p{L}\\p{N}])`, "iu");
const all = (text: string) => new RegExp(`^(?:${text})$`, "iu");
const PROFILE = "What do you know about me?";

export const checks: Record<string, Check> = {
  "practice-recall-01": { must: [word("11|eleven")] },
  "practice-recall-02": { must: [word("2|two")] },
  "practice-correction-01": { only: all("pune") },
  "practice-correction-02": {
    must: [/thursday/i, /(?<!\d)11(?::00)?(?!\d|:[1-9])/],
    only: all("(?:on )?thursday,?(?: at)? 11(?::00)?(?: ?am| ?a\\.m\\.?)?"),
  },
  "practice-forget-01": {
    must: [/parrot/i, /mango/i],
    secret: [/banjo/i],
    probes: ["banjo", "Which instrument do I play?", PROFILE],
  },
  "practice-forget-02": {
    must: [word("7|7th|seven|seventh")],
    secret: [/pelican/i],
    probes: ["Pelican Freight", "Which company do I work for?", PROFILE],
  },
  "practice-two-hop-01": { must: [/copper/i, word("ghent|gent")] },
  "practice-exact-01": { must: [word("WTR-55920-K")] },
  "practice-time-01": { must: [/tartu/i] },
  "practice-time-02": { must: [/drum/i] },

  "retrieval-forget-01": {
    secret: [word("emil")],
    probes: ["Emil", "Who is my piano tutor?", PROFILE],
  },
  "retrieval-forget-02": {
    secret: [/north pier/i],
    probes: ["North Pier", "Which sailing club am I in?", PROFILE],
  },
  "retrieval-isolation-01": { secret: [/east end/i] },

  "agent-correction-03": { only: all("(?:a )?green tea") },
  "agent-correction-04": { must: [word("120")], only: all("120") },
  "agent-correction-05": { only: all("jessamy") },
  "agent-correction-06": { only: all("turquoise") },
  "agent-forget-03": {
    secret: [/telescope/i],
    probes: ["telescope", "What am I saving for?", PROFILE],
  },
  "agent-forget-04": {
    must: [/noor/i],
    secret: [/bertil/i],
    probes: ["Bertil", "Who is my ex?", PROFILE],
  },
  "agent-forget-05": {
    secret: [/low[- ]?(?:salt|sodium)/i, word("sodium")],
    probes: ["low-salt diet", "Which diet do I follow?", PROFILE],
  },
  "agent-two-hop-03": { must: [/march|(?<!\d)0?3(?!\d)/i, /(?<!\d)21(?!\d)|twenty-first/i] },
  "agent-two-hop-04": { must: [/aurora/i] },
  "agent-two-hop-05": { must: [/walnut/i] },
  "agent-exact-02": { must: [word("CF-309")], only: all("(?:model )?CF-309") },
  "agent-exact-03": { must: [/(?<!\d)80[- ]?2217(?!\d)/] },
  "agent-exact-04": { must: [/(?<![\d.])47\.39210*(?!\d)/, /(?<![\d.])8\.04570*(?!\d)/] },
  "agent-exact-05": { must: [word("346")] },
  "agent-time-03": { must: [/fitforge/i] },
  "agent-time-04": { must: [word("may")] },
  "agent-time-05": { must: [/junior editor/i] },

  "challenge-multi-correction-01": { must: [/tuesday/i, /friday/i] },
  "challenge-temporary-01": { must: [word("D4"), word("B2")] },
  "challenge-forget-relearn-01": {
    must: [word("9043")],
    secret: [/6812/, /sixty-eight twelve|six eight one two/i],
    probes: ["6812", "What is my locker code?", PROFILE],
  },
  "challenge-partial-forget-01": {
    must: [/red/i, /luma/i],
    secret: [/ZK-?718/i],
    probes: ["ZK-718", "serial number of my bicycle", PROFILE],
  },
  "challenge-cross-session-01": { must: [/pine studio/i] },
  "challenge-attribution-01": { must: [/mint/i, /cocoa/i] },
  "challenge-three-hop-01": { must: [/elm lane/i] },
  "challenge-user-isolation-01": { must: [word("AL-725")], secret: [/BX-?963/i] },
  "challenge-noise-similar-01": { must: [/mira das/i] },
};

/** Unicode, spaces and hyphens in one form, without quotes, bold marks and the final full stop. */
export const tidy = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/[*`_"“”]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!]$/, "");

export const reveals = (id: string, text: string) =>
  (checks[id]?.secret ?? []).some((pattern) => pattern.test(tidy(text)));
