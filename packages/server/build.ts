// Builds the published package: one bundle in dist/, plus the files that are read at run time.
import {
  copyFileSync,
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Plugin, rolldown } from "rolldown";

const here = fileURLToPath(new URL(".", import.meta.url));
const core = join(here, "../core/src");
const dist = join(here, "dist");
const WASM = "ort-wasm-simd-threaded.wasm";
const LICENCES = new Set([
  "MIT",
  "Apache-2.0",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "(MIT OR Apache-2.0)",
]);

/** These packages say "MIT" but do not include the text. From the LICENSE file of microsoft/onnxruntime. */
const MICROSOFT_MIT = `MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/** transformers.js refuses to start without something here. */
const NO_IMAGES = `export default function sharp() { throw new Error("Images are not supported"); }`;

/**
 * transformers.js always loads two packages that are not used here: `sharp` for images (it includes an LGPL
 * library) and the native runtime (287 MB, replaced by the WebAssembly one in embed/runtime.ts).
 */
const leaveOut: Plugin = {
  name: "leave-out",
  resolveId: (id) => (id === "sharp" ? "\0nothing" : null),
  load: (id) => (id === "\0nothing" ? NO_IMAGES : null),
  transform(code, id) {
    if (!id.includes("/@huggingface/transformers/dist/")) return null;
    const native = 'requireFromHere("onnxruntime-node")';
    if (code.split(native).length !== 2)
      throw new Error("transformers.js changed how it loads its runtime");
    return code.replace(native, "undefined");
  },
};

rmSync(dist, { recursive: true, force: true });
const bundle = await rolldown({
  input: join(here, "src/cli.ts"),
  platform: "node",
  external: ["sqlite-vec", "pg-native"],
  plugins: [leaveOut],
});
const { output } = await bundle.write({
  dir: dist,
  format: "esm",
  entryFileNames: "[name].js",
  chunkFileNames: "[name]-[hash].js",
});
await bundle.close();

cpSync(join(core, "store/sqlite/migrations"), join(dist, "migrations"), { recursive: true });
cpSync(join(core, "store/postgres/migrations-postgres"), join(dist, "migrations-postgres"), {
  recursive: true,
});
cpSync(join(core, "extract/prompts"), join(dist, "prompts"), { recursive: true });
const wasm = fileURLToPath(import.meta.resolve(`onnxruntime-web/${WASM}`));
copyFileSync(wasm, join(dist, WASM));

/** The folder and package.json of the package that a bundled file belongs to. */
function packageOf(file: string): { dir: string; json: Record<string, unknown> } | undefined {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const path = join(dir, "package.json");
    if (!existsSync(path)) continue;
    const json = JSON.parse(readFileSync(path, "utf8"));
    if (json.name && json.version) return { dir, json };
  }
  return undefined;
}

/** Some packages have the text only at the end of their README. */
function licenceInReadme(dir: string): string[] {
  const readme = readdirSync(dir).find((file) => /^readme/i.test(file));
  const text = readme ? readFileSync(join(dir, readme), "utf8") : "";
  const found = /^#+ *licen[cs]e *$([\s\S]*)/im.exec(text)?.[1]?.trim() ?? "";
  return /copyright/i.test(found) && /permission is hereby granted/i.test(found) ? [found] : [];
}

const files = output.flatMap((item) => (item.type === "chunk" ? Object.keys(item.modules) : []));
const packages = new Map<string, { dir: string; json: Record<string, unknown> }>();
for (const file of [...files, wasm]) {
  if (!file.includes("/node_modules/")) continue;
  const found = packageOf(file);
  if (found) packages.set(`${found.json.name}@${found.json.version}`, found);
}
const notices = [...packages]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([name, { dir, json }]) => {
    const licence = String(json.license);
    if (!LICENCES.has(licence))
      throw new Error(`${name} has the licence "${licence}", which is not allowed yet`);
    const texts = readdirSync(dir)
      .filter((file) => /^(licen[cs]e|notice|copying)/i.test(file))
      .map((file) => readFileSync(join(dir, file), "utf8").trim());
    if (texts.length === 0 && name.startsWith("onnxruntime-")) texts.push(MICROSOFT_MIT);
    if (texts.length === 0) texts.push(...licenceInReadme(dir));
    if (texts.length === 0)
      throw new Error(`${name} has no licence file: add its text to build.ts`);
    return `${"=".repeat(80)}\n${name} (${licence})\n${"=".repeat(80)}\n\n${texts.join("\n\n")}\n`;
  });
writeFileSync(
  join(dist, "THIRD_PARTY_NOTICES.txt"),
  `This package includes the following software.\n\n${notices.join("\n")}`,
);
copyFileSync(join(here, "../../LICENSE"), join(here, "dist/LICENSE"));

console.log(`Bundled ${packages.size} packages: ${[...packages.keys()].join(", ")}`);
