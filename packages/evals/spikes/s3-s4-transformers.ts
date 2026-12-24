// S3: cross-encoder on CPU. S4: bge-small embeddings.
import {
  AutoModelForSequenceClassification,
  AutoTokenizer,
  cos_sim,
  pipeline,
} from "@huggingface/transformers";

const t0 = performance.now();
const embed = await pipeline("feature-extraction", "Xenova/bge-small-en-v1.5", { dtype: "q8" });
console.log("embedder load ms", Math.round(performance.now() - t0));
const texts = Array.from({ length: 100 }, (_, i) => `Person ${i} keeps ${i + 2} plants at home.`);
const t1 = performance.now();
const out = await embed(texts, { pooling: "cls", normalize: true });
console.log("100 texts ms", Math.round(performance.now() - t1), "dims", out.dims);
const trio = await embed(
  ["Tara lives in Pune.", "Tara's home is in Pune.", "The printer is out of toner."],
  { pooling: "cls", normalize: true },
);
const [a, b, c] = trio.tolist() as [number[], number[], number[]];
const same = cos_sim(a, b);
const other = cos_sim(a, c);
console.log("cosine same", same.toFixed(3), "unrelated", other.toFixed(3));
const t2 = performance.now();
await embed("one query", { pooling: "cls", normalize: true });
console.log("single query ms", (performance.now() - t2).toFixed(1));
console.log(out.dims[1] === 384 && same > other + 0.1 ? "S4 PASS" : "S4 FAIL");

const id = "Xenova/ms-marco-MiniLM-L-6-v2";
const tokenizer = await AutoTokenizer.from_pretrained(id);
const model = await AutoModelForSequenceClassification.from_pretrained(id, { dtype: "q8" });
const query = "Where does Tara live?";
const docs = Array.from({ length: 19 }, (_, i) => `Shipment ${i} left the warehouse on time.`);
docs.push("Tara moved to Pune last month and rents a flat there.");
const score = async () => {
  const inputs = tokenizer(Array(docs.length).fill(query), {
    text_pair: docs,
    padding: true,
    truncation: true,
  });
  const { logits } = await model(inputs);
  return (logits.tolist() as number[][]).map((r) => r[0] ?? Number.NEGATIVE_INFINITY);
};
await score();
const t3 = performance.now();
const scores = await score();
const warm = performance.now() - t3;
const best = scores.indexOf(Math.max(...scores));
console.log("20 pairs warm ms", Math.round(warm), "best index", best, "(expect 19)");
console.log(warm < 1500 && best === 19 ? "S3 PASS" : "S3 FAIL");
