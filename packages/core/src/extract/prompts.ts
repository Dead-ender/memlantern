import { readFileSync } from "node:fs";

export type Prompt = { name: string; version: number; text: string };

/** Reads a prompt file: a version number in the front matter, then the text. */
function load(name: string): Prompt {
  const file = readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), "utf8");
  const match = /^---\r?\nversion: (\d+)\r?\n---\r?\n([\s\S]+)$/.exec(file);
  if (!match?.[1] || !match[2]) throw new Error(`Prompt "${name}" has no version`);
  return { name, version: Number(match[1]), text: match[2].trim() };
}

export const PROMPTS = {
  facts: load("facts"),
  conflict: load("conflict"),
  links: load("links"),
};

/** Saved with every ingest, so that results can be traced to the prompts that made them. */
export const PROMPT_VERSIONS = Object.values(PROMPTS)
  .map(({ name, version }) => `${name}@${version}`)
  .join(",");
