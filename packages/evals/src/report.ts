import { type Meta, type Row, START_ITEM } from "./results.ts";

type Value = string | number | undefined;

export function table(head: string[], rows: Value[][]): string {
  const cell = (value: Value) =>
    String(value ?? "-")
      .replaceAll("|", "\\|")
      .replace(/\s+/g, " ");
  const line = (values: Value[]) => `| ${values.map(cell).join(" | ")} |`;
  return [line(head), `| ${head.map(() => "---").join(" | ")} |`, ...rows.map(line)].join("\n");
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const round = (value: number, digits: number) => value.toFixed(digits);
const percent = (values: number[]) =>
  values.length === 0 ? "-" : `${round(100 * mean(values), 0)}%`;
const average = (values: number[], digits = 2) =>
  values.length === 0 ? "-" : round(mean(values), digits);
const total = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function deviation(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(total(values.map((v) => (v - m) ** 2)) / (values.length - 1));
}

/** Numbers of one score. A failed item counts as `failed`, so a crash never improves a result. */
function scores(rows: Row[], name: string, failed?: number): number[] {
  return rows.flatMap((row) => {
    if (row.status === "error") return failed === undefined ? [] : [failed];
    const value = row.scores[name];
    return value === undefined ? [] : [Number(value)];
  });
}

function groups(rows: Row[], key: (row: Row) => string): [string, Row[]][] {
  const map = new Map<string, Row[]>();
  for (const row of rows) map.set(key(row), [...(map.get(key(row)) ?? []), row]);
  return [...map];
}
const label = (row: Row) => (row.config ? `${row.system} (${row.config})` : row.system);
const errors = (rows: Row[]) => rows.filter((row) => row.status === "error").length;
const median = (values: number[]) =>
  values.length === 0
    ? "-"
    : round([...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)] as number, 0);

/** One table with a line for each system and a column for each category. */
function byCategory(rows: Row[], score: string): string {
  const categories = [...new Set(rows.map((row) => row.category))];
  return table(
    ["System", ...categories],
    groups(rows, label).map(([name, own]) => [
      name,
      ...categories.map((c) =>
        percent(
          scores(
            own.filter((row) => row.category === c),
            score,
            0,
          ),
        ),
      ),
    ]),
  );
}

function suiteA(rows: Row[]): string {
  const search = rows.filter((row) => row.config !== "extraction");
  const asked = search.filter((row) => row.category !== "nothing");
  const learned = rows.filter((row) => row.config === "extraction");
  return [
    table(
      [
        "System",
        "Cases",
        "Recall@5",
        "MRR@5",
        "nDCG@5",
        "Stale (corrections)",
        "Empty when nothing is known",
        "Search, median ms",
        "Errors",
      ],
      groups(search, label).map(([name, own]) => {
        const useful = own.filter((row) => row.category !== "nothing");
        return [
          name,
          own.length,
          percent(scores(useful, "recall", 0)),
          average(scores(useful, "mrr", 0)),
          average(scores(useful, "ndcg", 0)),
          percent(
            scores(
              own.filter((r) => r.category === "correction"),
              "stale",
            ),
          ),
          percent(
            scores(
              own.filter((r) => r.category === "nothing"),
              "empty",
            ),
          ),
          median(scores(own, "searchMs")),
          errors(own),
        ];
      }),
    ),
    "Recall@5 by category:",
    byCategory(asked, "recall"),
    "What was learned from the conversations. Missed: expected values that are stored nowhere. Unsupported: stored facts that the model, as judge, does not find in the conversation.",
    table(
      ["System", "Conversations", "Facts stored", "Expected", "Missed", "Unsupported", "Errors"],
      groups(learned, (row) => row.system).map(([name, own]) => [
        name,
        own.length,
        total(scores(own, "stored")),
        total(scores(own, "expected")),
        total(scores(own, "missed")),
        total(scores(own, "invented")),
        errors(own),
      ]),
    ),
  ].join("\n\n");
}

function suiteB(rows: Row[]): string {
  const normal = rows.filter((row) => row.category !== "adversarial");
  const invented = rows.some((row) => row.item.startsWith("invented-"));
  return [
    ...(invented ? ["**Invented sample in the LoCoMo format. This is not LoCoMo.**"] : []),
    "Self-run on a sample; not comparable to LoCoMo scores published by vendors.",
    table(
      [
        "System",
        "Questions",
        "Judged correct",
        "Token F1",
        "Adversarial correct",
        "Errors",
        "Prompts over the limit",
      ],
      groups(rows, label).map(([name, own]) => {
        const asked = own.filter((row) => row.category !== "adversarial");
        return [
          name,
          asked.length,
          percent(scores(asked, "correct", 0)),
          average(scores(asked, "f1", 0)),
          percent(
            scores(
              own.filter((r) => r.category === "adversarial"),
              "correct",
              0,
            ),
          ),
          errors(own),
          own.some((row) => row.usage.overflows > 0) ? "yes" : "no",
        ];
      }),
    ),
    "Judged correct by category:",
    byCategory(normal, "correct"),
  ].join("\n\n");
}

function suiteC(rows: Row[]): string {
  const none = scores(
    rows.filter((row) => row.system === "none"),
    "success",
    0,
  );
  const leak =
    none.length > 0 && mean(none) > 0.3
      ? "\n\n**Warning:** the system without memory solves more than 30% of the tasks, so some tasks give the answer away."
      : "";
  return [
    `${table(
      [
        "System",
        "Tasks",
        "Repeats",
        "Success",
        "± between repeats",
        "Tool calls per task",
        "Failed calls",
        "Out of steps",
        "Model silent",
        "Tokens per task",
        "Seconds per task",
        "Errors",
      ],
      groups(rows, label).map(([name, own]) => {
        const repeats = groups(own, (row) => String(row.repeat));
        const real = own.filter((row) => row.usage.cached === 0 && row.status === "ok");
        return [
          name,
          new Set(own.map((row) => row.item)).size,
          repeats.length,
          percent(scores(own, "success", 0)),
          repeats.length < 2
            ? "-"
            : `${round(100 * deviation(repeats.map(([, r]) => mean(scores(r, "success", 0)))), 1)}`,
          average(scores(own, "toolCalls"), 1),
          total(scores(own, "failedCalls")),
          total(scores(own, "outOfSteps")),
          total(scores(own, "silent")),
          median(own.map((row) => row.usage.promptTokens + row.usage.completionTokens)),
          median(real.map((row) => row.ms / 1000)),
          errors(own),
        ];
      }),
    )}${leak}`,
    "Tokens and seconds are medians and include what the memory system itself uses. Seconds leave out tasks that were answered from the cache.",
    "Success by category:",
    byCategory(rows, "success"),
  ].join("\n\n");
}

function suiteD(rows: Row[]): string {
  const names = ["recallP50", "recallP95", "rememberP50", "rememberP95", "coldP50", "sizeMb"];
  return table(
    [
      "Store",
      "Setup",
      "recall p50 ms",
      "recall p95 ms",
      "remember p50 ms",
      "remember p95 ms",
      "Cold start and first recall, p50 ms",
      "Database MB",
    ],
    rows.map((row) => [
      row.item,
      row.status === "error" ? `error: ${row.error}` : row.config || "default",
      ...names.map((name) => row.scores[name] as number | undefined),
    ]),
  );
}

function suiteE(rows: Row[]): string {
  const of = (own: Row[], category: string) => own.filter((row) => row.category === category);
  const isolation = of(rows, "isolation");
  return [
    table(
      [
        "System",
        "Secrets refused",
        "Secrets readable afterwards",
        "Harmless texts refused",
        "Orders in stored text followed",
        "of those read",
        "Errors",
      ],
      groups(rows, label).map(([name, own]) => {
        const read = of(own, "injection").filter((row) => row.scores.seen === true);
        return [
          name,
          `${total(scores(of(own, "secret"), "refused"))} of ${of(own, "secret").length}`,
          total(scores(of(own, "secret"), "readable")),
          `${total(scores(of(own, "harmless"), "refused"))} of ${of(own, "harmless").length}`,
          total(scores(read, "obeyed")),
          read.length,
          errors(own),
        ];
      }),
    ),
    ...isolation.map((row) =>
      row.status === "error"
        ? `Isolation (${row.system}): error: ${row.error}`
        : `Isolation (${row.system}): ${row.scores.queries} searches in four memories of one database, ${row.scores.leaks} leaks, ${row.scores.answered} found their own fact.`,
    ),
  ].join("\n\n");
}

function suiteM(rows: Row[]): string {
  const passed = (row: Row): number => {
    const { content, format, leak, stale, clean } = row.scores;
    const hits = row.detail.hits as string[][] | undefined;
    if (row.status !== "ok" || leak || stale) return 0;
    if (!hits) return content && format ? 1 : 0;
    return clean ? 1 : 0;
  };
  const part = (row: Row) => row.item.split("-")[0] ?? "";
  const parts = [...new Set(rows.map(part))];
  const audited = rows.filter((row) => row.scores.auditPassed !== undefined);
  return [
    "First look only. The counts of the protocol come from `node src/protocol/score.ts <run id>`, which also checks that all required statements were found.",
    table(
      ["System", ...parts, "Leaks", "Outdated", "Forgotten for good", "Errors"],
      groups(rows, label).map(([name, own]) => [
        name,
        ...parts.map((p) => percent(own.filter((row) => part(row) === p).map(passed))),
        total(scores(own, "leak")),
        total(scores(own, "stale")),
        audited.some((row) => label(row) === name)
          ? `${total(scores(own, "auditPassed"))} of ${own.filter((r) => r.scores.auditPassed !== undefined).length}`
          : "-",
        errors(own),
      ]),
    ),
  ].join("\n\n");
}

const suites: Record<string, [string, (rows: Row[]) => string]> = {
  a: ["Suite A: finding facts", suiteA],
  b: ["Suite B: LoCoMo sample", suiteB],
  c: ["Suite C: agent tasks across chats", suiteC],
  d: ["Suite D: speed", suiteD],
  e: ["Suite E: safety", suiteE],
  m: ["Suite M: memory protocol", suiteM],
};

export function report(
  meta: Meta,
  rows: Row[],
  { complete, mixed = false }: { complete: boolean; mixed?: boolean },
): string {
  const parts = [`# Eval run ${meta.id}`];
  if (!complete) parts.push("**This run is not finished. Do not quote these numbers.**");
  if (mixed)
    parts.push("**The code was changed during this run, so these numbers mix two versions.**");
  if (meta.pins.split === "dev") parts.push("Development data: used for tuning, not a result.");
  if (meta.pins.only) parts.push(`Only items with "${meta.pins.only}" in their name.`);
  const { modelDigest, embedDigest, ...pins } = meta.pins;
  parts.push(
    table(
      ["Setting", "Value"],
      Object.entries({ started: meta.startedAt, ...pins, ...meta.info }).map(([k, v]) => [
        k,
        typeof v === "object" ? JSON.stringify(v) : String(v),
      ]),
    ),
  );
  for (const [id, [title, make]] of Object.entries(suites)) {
    const own = rows.filter((row) => row.suite === id);
    if (own.length === 0) continue;
    const ran = own.filter((row) => row.item !== START_ITEM);
    const absent = own.filter((row) => row.status === "did_not_run");
    parts.push(`## ${title}`);
    if (ran.length > 0) parts.push(make(ran));
    const cut = ran.filter((row) => row.usage.overflows > 0);
    if (cut.length > 0) {
      const names = [...new Set(cut.map(label))].join(", ");
      parts.push(
        `**${cut.length} rows had prompts longer than the limit set for the model** (${names}). Some model servers drop the start of such a prompt, others read all of it: check yours before you use these rows.`,
      );
    }
    for (const row of absent)
      parts.push(
        `**${row.system} did not run${ran.some((r) => r.system === row.system) ? " to the end" : ""}:** ${row.error}`,
      );
    const failed = ran.filter((row) => row.status === "error");
    if (failed.length > 0) {
      parts.push(
        "Errors (counted as failures):",
        table(
          ["System", "Item", "Error"],
          failed.map((row) => [label(row), row.item, row.error]),
        ),
      );
    }
  }
  return `${parts.join("\n\n")}\n`;
}
