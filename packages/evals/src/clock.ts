// Loaded before a server under test (node --import). Its clock starts at EVAL_CLOCK and then runs normally,
// so that a conversation from last spring is stored with a date from last spring.
const Real = Date;
const offset = Real.parse(process.env.EVAL_CLOCK ?? "") - Real.now();
if (Number.isNaN(offset)) throw new Error("EVAL_CLOCK is not a date");

globalThis.Date = new Proxy(Real, {
  construct: (target, args, self) =>
    Reflect.construct(target, args.length === 0 ? [Real.now() + offset] : args, self),
  apply: () => new Real(Real.now() + offset).toString(),
  get: (target, key) => (key === "now" ? () => Real.now() + offset : Reflect.get(target, key)),
});
